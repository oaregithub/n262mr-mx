import { analyze } from './trends.js';
// N262MR maintenance app: API Worker. Static files in /public are served by Workers Assets.
// Every request is expected to pass Cloudflare Access first. The Worker re-checks the
// Access JWT and an email allowlist so a misconfigured Access app does not expose data.

const enc = new TextEncoder();
let jwksCache = null;
let lastAud = null;

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}

async function verifyAccess(request, env) {
  if (env.DEV_USER) return env.DEV_USER; // local `wrangler dev` only (set in .dev.vars)
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || !env.ACCESS_TEAM_DOMAIN) return null;
  const [h, p, sig] = token.split('.');
  const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(h)));
  const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)));
  if (!jwksCache || jwksCache.at < Date.now() - 3600e3) {
    const r = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
    jwksCache = { at: Date.now(), keys: (await r.json()).keys };
  }
  const jwk = jwksCache.keys.find(k => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sig), enc.encode(`${h}.${p}`));
  if (!ok) return null;
  if (payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return null;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  // Pin to this app's AUD tag when one is configured; until then any token from the team is accepted
  // (the email allowlist below still applies).
  const pinned = env.ACCESS_AUD && !env.ACCESS_AUD.startsWith('REPLACE');
  if (pinned && !aud.includes(env.ACCESS_AUD)) return null;
  lastAud = aud;
  if (payload.exp * 1000 < Date.now()) return null;
  return payload.email || null;
}

function allowed(email, env) {
  const list = (env.ALLOWED_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  return email && list.includes(email.toLowerCase());
}

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});
const now = () => new Date().toISOString();

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const email = await verifyAccess(request, env);
    if (!allowed(email, env)) return new Response('Not authorised', { status: 403 });

    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    try {
      return await api(request, env, url, email);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500);
    }
  }
};

async function body(request) { return request.json().catch(() => ({})); }

async function api(request, env, url, email) {
  const db = env.DB;
  const m = request.method;
  const parts = url.pathname.replace(/^\/api\//, '').split('/').filter(Boolean);
  const [res, id, sub] = parts;

  if (res === 'me') return json({ email, names: env.USER_NAMES ? JSON.parse(env.USER_NAMES) : {}, accessAud: lastAud });

  if (res === 'status' && m === 'GET') {
    const [tach, due, squawks, jobs] = await Promise.all([
      db.prepare("SELECT value, updated_at, updated_by FROM settings WHERE key='tach'").first(),
      db.prepare('SELECT * FROM due_items ORDER BY sort, id').all(),
      db.prepare("SELECT * FROM squawks WHERE status != 'closed' ORDER BY grounding DESC, id DESC").all(),
      db.prepare("SELECT * FROM jobs WHERE status='open' ORDER BY id DESC").all()
    ]);
    return json({ tach, due: due.results, squawks: squawks.results, openJobs: jobs.results });
  }

  if (res === 'tach' && m === 'PUT') {
    const b = await body(request);
    const v = Number(b.value);
    if (!isFinite(v)) return json({ error: 'bad tach' }, 400);
    await db.prepare("INSERT OR REPLACE INTO settings (key,value,updated_at,updated_by) VALUES ('tach',?,?,?)").bind(String(v), now(), email).run();
    return json({ ok: true });
  }

  if (res === 'due') {
    if (m === 'PUT' && id) {
      const b = await body(request);
      const cols = ['item', 'category', 'source', 'interval_months', 'interval_hours', 'last_date', 'last_tach', 'fixed_next_date', 'notes'];
      const set = cols.filter(c => c in b);
      if (!set.length) return json({ error: 'nothing to update' }, 400);
      await db.prepare(`UPDATE due_items SET ${set.map(c => c + '=?').join(',')}, updated_at=?, updated_by=? WHERE id=?`)
        .bind(...set.map(c => b[c] === '' ? null : b[c]), now(), email, id).run();
      return json({ ok: true });
    }
    if (m === 'POST') {
      const b = await body(request);
      const r = await db.prepare('INSERT INTO due_items (item,category,source,interval_months,interval_hours,last_date,last_tach,fixed_next_date,notes,sort,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?,999,?,?)')
        .bind(b.item, b.category || null, b.source || null, b.interval_months || null, b.interval_hours || null, b.last_date || null, b.last_tach || null, b.fixed_next_date || null, b.notes || null, now(), email).run();
      return json({ id: r.meta.last_row_id });
    }
  }

  if (res === 'squawks') {
    if (m === 'GET') {
      const r = await db.prepare('SELECT * FROM squawks ORDER BY (status=\'closed\'), id DESC LIMIT 200').all();
      return json(r.results);
    }
    if (m === 'POST' && !id) {
      const b = await body(request);
      if (!b.title) return json({ error: 'title required' }, 400);
      const r = await db.prepare('INSERT INTO squawks (title,detail,grounding,status,created_at,created_by,job_id) VALUES (?,?,?,?,?,?,?)')
        .bind(b.title, b.detail || null, b.grounding ? 1 : 0, 'open', b.created_at || now(), email, b.job_id || null).run();
      return json({ id: r.meta.last_row_id });
    }
    if (m === 'PUT' && id) {
      const b = await body(request);
      if (b.status === 'closed') {
        await db.prepare('UPDATE squawks SET status=?, resolution=?, closed_at=?, closed_by=?, job_id=COALESCE(?,job_id) WHERE id=?')
          .bind('closed', b.resolution || null, now(), email, b.job_id || null, id).run();
      } else {
        await db.prepare('UPDATE squawks SET status=COALESCE(?,status), title=COALESCE(?,title), detail=COALESCE(?,detail), grounding=COALESCE(?,grounding) WHERE id=?')
          .bind(b.status || null, b.title || null, b.detail || null, b.grounding == null ? null : (b.grounding ? 1 : 0), id).run();
      }
      return json({ ok: true });
    }
  }

  if (res === 'jobs') {
    if (m === 'GET' && !id) {
      const r = await db.prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT 100').all();
      return json(r.results);
    }
    if (m === 'GET' && id) {
      const job = await db.prepare('SELECT * FROM jobs WHERE id=?').bind(id).first();
      if (!job) return json({ error: 'not found' }, 404);
      const items = await db.prepare('SELECT * FROM job_items WHERE job_id=?').bind(id).all();
      const photos = await db.prepare('SELECT id, step_id, created_by, created_at FROM photos WHERE job_id=? ORDER BY id').bind(id).all();
      const squawks = await db.prepare('SELECT * FROM squawks WHERE job_id=?').bind(id).all();
      return json({ job, items: items.results, photos: photos.results, squawks: squawks.results });
    }
    if (m === 'POST' && !id) {
      const b = await body(request);
      const r = await db.prepare('INSERT INTO jobs (guide,title,status,opened_at,opened_by,tach_start) VALUES (?,?,?,?,?,?)')
        .bind(b.guide || null, b.title || 'Maintenance', 'open', now(), email, b.tach_start || null).run();
      return json({ id: r.meta.last_row_id });
    }
    if (m === 'PUT' && id && sub === 'items') {
      // Batch of step updates (also used to flush the offline outbox).
      const b = await body(request);
      const stmts = (b.items || []).map(it => db.prepare(
        `INSERT INTO job_items (job_id,step_id,result,note,data,updated_at,updated_by) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(job_id,step_id) DO UPDATE SET result=excluded.result, note=excluded.note, data=excluded.data,
         updated_at=excluded.updated_at, updated_by=excluded.updated_by WHERE excluded.updated_at >= job_items.updated_at`
      ).bind(id, it.step_id, it.result || null, it.note || null, JSON.stringify(it.data || {}), it.updated_at || now(), email));
      if (stmts.length) await db.batch(stmts);
      return json({ ok: true, n: stmts.length });
    }
    if (m === 'POST' && id && sub === 'close') {
      const b = await body(request);
      const job = await db.prepare('SELECT * FROM jobs WHERE id=?').bind(id).first();
      if (!job) return json({ error: 'not found' }, 404);
      const date = b.date || now().slice(0, 10);
      const stmts = [
        db.prepare("UPDATE jobs SET status='closed', closed_at=?, closed_by=?, tach_end=?, summary=?, logbook_text=? WHERE id=?")
          .bind(now(), email, b.tach_end ?? null, b.summary || null, b.logbook_text || null, id)
      ];
      if (b.logbook_text) stmts.push(db.prepare('INSERT INTO logbook (date,tach,book,kind,text,signed_by,source,job_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(date, b.tach_end ?? null, b.book || 'engine', b.kind || null, b.logbook_text, b.signed_by || email, 'app', id, now()));
      for (const dueId of (b.due_ids || [])) stmts.push(db.prepare('UPDATE due_items SET last_date=?, last_tach=?, updated_at=?, updated_by=? WHERE id=?')
        .bind(date, b.tach_end ?? null, now(), email, dueId));
      if (b.tach_end) stmts.push(db.prepare("INSERT OR REPLACE INTO settings (key,value,updated_at,updated_by) VALUES ('tach',?,?,?)").bind(String(b.tach_end), now(), email));
      await db.batch(stmts);
      return json({ ok: true });
    }
  }

  if (res === 'photos') {
    if (m === 'POST') {
      const ct = request.headers.get('content-type') || 'image/jpeg';
      const jobId = url.searchParams.get('job');
      const step = url.searchParams.get('step');
      const squawk = url.searchParams.get('squawk');
      const logId = url.searchParams.get('logbook');
      const key = `photos/${jobId || (logId ? 'logbook-' + logId : 'squawk-' + squawk)}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
      await env.PHOTOS.put(key, request.body, { httpMetadata: { contentType: ct } });
      const r = await db.prepare('INSERT INTO photos (job_id,step_id,squawk_id,logbook_id,r2_key,content_type,created_at,created_by) VALUES (?,?,?,?,?,?,?,?)')
        .bind(jobId || null, step || null, squawk || null, logId || null, key, ct, now(), email).run();
      return json({ id: r.meta.last_row_id });
    }
    if (m === 'GET' && id) {
      const p = await db.prepare('SELECT * FROM photos WHERE id=?').bind(id).first();
      if (!p) return new Response('not found', { status: 404 });
      const obj = await env.PHOTOS.get(p.r2_key);
      if (!obj) return new Response('not found', { status: 404 });
      return new Response(obj.body, { headers: { 'content-type': p.content_type || 'image/jpeg', 'cache-control': 'private, max-age=31536000' } });
    }
  }

  if (res === 'logbook') {
    if (m === 'GET') {
      const r = await db.prepare('SELECT * FROM logbook ORDER BY date DESC, id DESC LIMIT 2000').all();
      const ph = await db.prepare('SELECT id, logbook_id, job_id, created_at, created_by FROM photos WHERE logbook_id IS NOT NULL OR job_id IN (SELECT job_id FROM logbook WHERE job_id IS NOT NULL)').all();
      for (const e of r.results) e.photos = ph.results.filter(p => p.logbook_id === e.id);
      return json(r.results);
    }
    const cols = ['date', 'tach', 'hobbs', 'book', 'kind', 'text', 'signed_by'];
    if (m === 'POST' && !id) {
      const b = await body(request);
      if (!b.text || !b.date) return json({ error: 'date and text required' }, 400);
      const r = await db.prepare(`INSERT INTO logbook (${cols.join(',')},source,created_at,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,'manual',?,?,?)`)
        .bind(...cols.map(c => b[c] === '' || b[c] == null ? null : b[c]), now(), now(), email).run();
      return json({ id: r.meta.last_row_id });
    }
    if (m === 'PUT' && id) {
      const b = await body(request);
      const set = cols.filter(c => c in b);
      await db.prepare(`UPDATE logbook SET ${set.map(c => c + '=?').join(',')}, uncertain=COALESCE(?,uncertain), updated_at=?, updated_by=? WHERE id=?`)
        .bind(...set.map(c => b[c] === '' ? null : b[c]), b.uncertain == null ? null : (b.uncertain ? 1 : 0), now(), email, id).run();
      return json({ ok: true });
    }
  }

  if (res === 'trends' && m === 'GET') {
    const all = (await db.prepare('SELECT id,start_utc,date,air_min,hobbs_end,summary,series FROM flights ORDER BY start_utc').all()).results;
    return json(analyze(all));
  }

  if (res === 'ping') { // connection test from the import page: echoes how many bytes arrived
    const n = m === 'POST' ? (await request.arrayBuffer()).byteLength : 0;
    return json({ ok: true, bytes: n, email, at: now() });
  }
  if (res === 'flightfiles') { // raw EFIS log files, full resolution, kept in R2 for analysis
    if (m === 'GET' && !id) { const l = await env.PHOTOS.list({ prefix: 'flightlogs/' }); return json(l.objects.map(o => ({ key: o.key, size: o.size, uploaded: o.uploaded, name: o.customMetadata && o.customMetadata.name, by: o.customMetadata && o.customMetadata.by }))); }
    if (m === 'GET' && id) { const o = await env.PHOTOS.get('flightlogs/' + decodeURIComponent(parts.slice(1).join('/'))); if (!o) return json({ error: 'not found' }, 404);
      return new Response(o.body, { headers: { 'content-type': 'text/csv', 'content-disposition': `attachment; filename="${(o.customMetadata && o.customMetadata.name || 'log.csv').replace(/"/g, '')}"`, 'cache-control': 'private, no-store' } }); }
    if (m === 'POST') {
      const name = (url.searchParams.get('name') || 'log').replace(/[^\w .+-]/g, '_').slice(0, 120), sha = (url.searchParams.get('sha') || '').replace(/[^0-9a-f]/g, '').slice(0, 64);
      if (!sha) return json({ error: 'sha required' }, 400);
      const key = `flightlogs/${sha}-${name}`;
      if (await env.PHOTOS.head(key)) return json({ ok: true, key, existed: true });
      // The app gzips logs before upload (slow FBO uplinks); store the original CSV.
      const body = request.headers.get('x-gzip') === '1' ? await new Response(request.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : await request.arrayBuffer();
      await env.PHOTOS.put(key, body, { customMetadata: { name, by: email, at: now() } });
      return json({ ok: true, key, existed: false });
    }
  }

  if (res === 'flights') {
    const LIST = 'id,start_utc,end_utc,date,duration_min,air_min,hobbs_start,hobbs_end,summary,notes,created_at,created_by';
    if (m === 'GET' && !id) return json((await db.prepare(`SELECT ${LIST} FROM flights ORDER BY start_utc DESC`).all()).results);
    if (m === 'GET' && id) { const f = await db.prepare('SELECT * FROM flights WHERE id=?').bind(id).first(); return f ? json(f) : json({ error: 'not found' }, 404); }
    if (m === 'POST' && !id) {
      const b = await body(request); const list = Array.isArray(b.flights) ? b.flights : [];
      let added = 0, skipped = 0;
      for (const f of list) {
        if (!f.start_utc) continue;
        const r = await db.prepare('INSERT OR IGNORE INTO flights (start_utc,end_utc,date,duration_min,air_min,hobbs_start,hobbs_end,summary,track,series,notes,created_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(f.start_utc, f.end_utc || null, f.date || null, f.duration_min ?? null, f.air_min ?? null, f.hobbs_start ?? null, f.hobbs_end ?? null,
            JSON.stringify(f.summary || {}), JSON.stringify(f.track || []), JSON.stringify(f.series || {}), f.notes || null, now(), email).run();
        if (r.meta.changes) added++; else skipped++;
      }
      return json({ added, skipped });
    }
    if (m === 'PUT' && id) { const b = await body(request); await db.prepare('UPDATE flights SET notes=? WHERE id=?').bind(b.notes || null, id).run(); return json({ ok: true }); }
    if (m === 'DELETE' && id) { await db.prepare('DELETE FROM flights WHERE id=?').bind(id).run(); return json({ ok: true }); }
  }

  if (res === 'docs') {
    if (m === 'GET' && !id) return json((await db.prepare('SELECT * FROM docs ORDER BY category, doc_date DESC, title').all()).results);
    if (m === 'POST' && !id) {
      const sp = url.searchParams, ct = request.headers.get('content-type') || 'application/octet-stream';
      const title = sp.get('title'); if (!title) return json({ error: 'title required' }, 400);
      const key = `docs/${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
      const buf = await request.arrayBuffer();
      await env.PHOTOS.put(key, buf, { httpMetadata: { contentType: ct } });
      const r = await db.prepare('INSERT INTO docs (category,title,doc_date,notes,r2_key,filename,content_type,size,created_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(sp.get('category') || 'Other', title, sp.get('date') || null, sp.get('notes') || null, key, sp.get('filename') || null, ct, buf.byteLength, now(), email).run();
      return json({ id: r.meta.last_row_id });
    }
    if (m === 'GET' && id) {
      const d = await db.prepare('SELECT * FROM docs WHERE id=?').bind(id).first();
      const obj = d && await env.PHOTOS.get(d.r2_key);
      if (!obj) return new Response('not found', { status: 404 });
      return new Response(obj.body, { headers: { 'content-type': d.content_type || 'application/octet-stream', 'content-disposition': `inline; filename="${(d.filename || 'document').replace(/"/g, '')}"`, 'cache-control': 'private, no-store' } });
    }
    if (m === 'DELETE' && id) {
      const d = await db.prepare('SELECT * FROM docs WHERE id=?').bind(id).first();
      if (d) { await env.PHOTOS.delete(d.r2_key); await db.prepare('DELETE FROM docs WHERE id=?').bind(id).run(); }
      return json({ ok: true });
    }
  }

  if (res === 'compliance') {
    const cols = ['type', 'doc_id', 'date_posted', 'applies_to', 'subject', 'summary', 'link', 'applies', 'status', 'recurring',
      'date_complied', 'tach', 'method', 'logbook_ref', 'performed_by', 'what_to_check', 'source'];
    if (m === 'GET' && !id) {
      const r = await db.prepare('SELECT * FROM compliance ORDER BY recurring DESC, date_posted DESC, id').all();
      const last = await db.prepare("SELECT * FROM settings WHERE key='compliance_last_review'").first();
      return json({ items: r.results, last_review: last });
    }
    if (m === 'POST' && id === 'review') {
      const b = await body(request);
      await db.prepare("INSERT OR REPLACE INTO settings (key,value,updated_at,updated_by) VALUES ('compliance_last_review',?,?,?)")
        .bind(b.date || now().slice(0, 10), now(), email).run();
      return json({ ok: true });
    }
    if (m === 'POST' && !id) {
      const b = await body(request);
      if (!b.doc_id) return json({ error: 'doc_id required' }, 400);
      const r = await db.prepare(`INSERT INTO compliance (${cols.join(',')},updated_at,updated_by) VALUES (${cols.map(() => '?').join(',')},?,?)`)
        .bind(...cols.map(c => b[c] === '' || b[c] == null ? null : b[c]), now(), email).run();
      return json({ id: r.meta.last_row_id });
    }
    if (m === 'PUT' && id) {
      const b = await body(request);
      const set = cols.filter(c => c in b);
      const parts = set.map(c => c + '=?'), binds = set.map(c => b[c] === '' ? null : b[c]);
      if (b.reviewed) { parts.push('reviewed_at=?', 'reviewed_by=?'); binds.push(now().slice(0, 10), email); }
      parts.push('updated_at=?', 'updated_by=?'); binds.push(now(), email, id);
      await db.prepare(`UPDATE compliance SET ${parts.join(', ')} WHERE id=?`)
        .bind(...binds).run();
      return json({ ok: true });
    }
  }

  return json({ error: 'not found' }, 404);
}
