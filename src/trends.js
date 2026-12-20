// Engine and flight trend analysis, run on the server over every stored flight (downsampled ~10 s series).
// Each flight is reduced to cruise / idle metrics, then the newest flight is compared with the median of the flights before it.
const med = a => { a = a.filter(v => v != null && isFinite(v)).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const avg = a => { a = a.filter(v => v != null && isFinite(v)); return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null; };
const r1 = v => v == null ? null : Math.round(v * 10) / 10;
const slope = ys => { const p = ys.map((y, i) => [i, y]).filter(([, y]) => y != null); if (p.length < 4) return null; const n = p.length, mx = avg(p.map(q => q[0])), my = avg(p.map(q => q[1])); let a = 0, b = 0; for (const [x, y] of p) { a += (x - mx) * (y - my); b += (x - mx) ** 2; } return b ? a / b : null; };

export function flightMetrics(f) {
  const s = JSON.parse(f.series || '{}'), sum = JSON.parse(f.summary || '{}');
  const n = (s.t || []).length, idx = [...Array(n).keys()];
  // cruise: engine at power, flying, level-ish (use altitude change between samples since VS is not stored)
  const cruise = idx.filter(i => (s.rpm[i] || 0) > 2200 && (s.ias[i] || 0) > 80 && i > 0 && s.alt[i] != null && s.alt[i - 1] != null && Math.abs(s.alt[i] - s.alt[i - 1]) / (Math.max(1, s.t[i] - s.t[i - 1]) / 60) < 300);
  const climb = idx.filter(i => (s.rpm[i] || 0) > 2400 && (s.ias[i] || 0) > 60 && i > 0 && s.alt[i] != null && s.alt[i - 1] != null && (s.alt[i] - s.alt[i - 1]) / (Math.max(1, s.t[i] - s.t[i - 1]) / 60) > 500);
  const idle = idx.filter(i => (s.rpm[i] || 0) > 500 && (s.rpm[i] || 0) < 1200 && (s.ias[i] || 0) < 30);
  const at = (arr, ix) => avg(ix.map(i => arr && arr[i]));
  const cyl = k => [0, 1, 2, 3].map(c => r1(at(s[k] && s[k][c], cruise)));
  const cruiseCHT = cyl('cht'), cruiseEGT = cyl('egt');
  const climbCHT = [0, 1, 2, 3].map(c => r1(at(s.cht && s.cht[c], climb)));
  const spread = a => { a = a.filter(v => v != null); return a.length > 1 ? r1(Math.max(...a) - Math.min(...a)) : null; };
  // sudden single-cylinder EGT drops in cruise (> 100 °F below the others' change) — plug fouling, mag, injector
  let egtDrop = null;
  for (let j = 1; j < cruise.length; j++) {
    const i = cruise[j], p = cruise[j - 1]; if (s.t[i] - s.t[p] > 30) continue;
    const d = [0, 1, 2, 3].map(c => (s.egt[c][i] ?? 0) - (s.egt[c][p] ?? 0)), m = avg(d);
    d.forEach((v, c) => { if (v - m < -100 && (!egtDrop || v - m < egtDrop.by)) egtDrop = { cyl: c + 1, by: Math.round(v - m), t: s.t[i] }; });
  }
  return {
    id: f.id, date: f.date, start_utc: f.start_utc, air_min: f.air_min, hobbs_end: f.hobbs_end, cruise_min: r1(cruise.length * 10 / 60),
    cruise_rpm: r1(at(s.rpm, cruise)), cruise_ff: r1(at(s.ff, cruise)), cruise_cht: cruiseCHT, cruise_egt: cruiseEGT, cht_spread: spread(cruiseCHT), egt_spread: spread(cruiseEGT),
    climb_cht: climbCHT, cruise_oilT: r1(at(s.oilT, cruise)), cruise_oilP: r1(at(s.oilP, cruise)), idle_oilP: r1(med(idle.map(i => s.oilP[i]))),
    cruise_volts: r1(at(s.volts, cruise)), cht_max: sum.cht_max || [], over: sum.over || {}, egt_drop: egtDrop
  };
}

export function analyze(flights) {
  const M = flights.map(flightMetrics).sort((a, b) => a.start_utc < b.start_utc ? -1 : 1);
  const F = []; const add = (level, title, detail, m) => F.push({ level, title, detail, flight_id: m ? m.id : null, date: m ? m.date : null });
  const last = M[M.length - 1];
  // single-flight checks on the newest flight
  if (last) {
    const o = last.over || {};
    if (o.cht_max_s) add('alert', 'CHT above 450 °F', `${o.cht_max_s} s above the 450 °F limit on the last flight.`, last);
    else if (o.cht_desired_s > 300) add('watch', 'CHT above 400 °F for a long time', `${Math.round(o.cht_desired_s / 60)} min above 400 °F on the last flight (hottest ${Math.max(...last.cht_max.filter(v => v != null))} °F).`, last);
    if (o.oilT_s) add('alert', 'Oil temperature above 250 °F', `${o.oilT_s} s above the limit.`, last);
    if (o.oilP_low_s > 5) add('alert', 'Low oil pressure', `${o.oilP_low_s} s below 25 psi with the engine running.`, last);
    if (o.oilP_high_s > 30) add('watch', 'High oil pressure', `${o.oilP_high_s} s above 95 psi (normal on a cold start; check if warm).`, last);
    if (o.rpm_s > 10) add('watch', 'Overspeed', `${o.rpm_s} s above 2700 RPM. The MT prop is non-counterweighted: check governor and oil pressure to the prop.`, last);
    else if (o.rpm_s) add('info', 'Brief RPM spike above 2700', `${o.rpm_s} s. Probably a transient or sensor glitch; watch for repeats.`, last);
    if (last.cruise_volts != null && last.cruise_volts < 13.5) add('watch', 'Low bus voltage in cruise', `${last.cruise_volts} V average in cruise (expect about 13.8–14.4). Check alternator and regulator.`, last);
    if (last.egt_drop) add('watch', `Sudden EGT drop on cylinder ${last.egt_drop.cyl}`, `${-last.egt_drop.by} °F below the other cylinders' change, ${Math.round(last.egt_drop.t / 60)} min into the flight. Possible plug fouling, ignition or injector issue.`, last);
    const hot = last.climb_cht.filter(v => v != null);
    if (hot.length === 4) { const i = last.climb_cht.indexOf(Math.max(...hot)), lead = Math.max(...hot) - med(hot.filter((v, j) => j !== i)); if (lead > 25) add('info', `Cylinder ${i + 1} runs hottest in climb`, `About ${Math.round(lead)} °F above the other cylinders in climb. Check its baffling and cooling airflow; a consistent hot cylinder is often baffle seals.`, last); }
  }
  // trends: need history
  if (M.length >= 3) {
    const base = M.slice(Math.max(0, M.length - 11), M.length - 1), b = k => med(base.map(m => m[k]));
    const cmp = (k, lim1, lim2, title, unit, dir, why) => {
      const v = last[k], bv = b(k); if (v == null || bv == null) return; const d = (v - bv) * dir;
      if (d > lim2) add('alert', title, `${v}${unit} on the last flight vs ${r1(bv)}${unit} usual (${base.length} earlier flights). ${why}`, last);
      else if (d > lim1) add('watch', title, `${v}${unit} vs ${r1(bv)}${unit} usual. ${why}`, last);
    };
    cmp('cruise_oilP', 5, 10, 'Cruise oil pressure falling', ' psi', -1, 'Check oil level, filter, pressure relief and sender.');
    cmp('idle_oilP', 4, 8, 'Idle oil pressure falling', ' psi', -1, 'Hot-idle pressure is an early bearing-wear indicator.');
    cmp('cruise_oilT', 10, 20, 'Cruise oil temperature rising', ' °F', 1, 'Check oil cooler airflow, baffles and oil level.');
    cmp('cht_spread', 15, 30, 'CHT spread between cylinders growing', ' °F', 1, 'Check baffles, induction leaks and injector nozzles.');
    cmp('egt_spread', 50, 100, 'EGT spread between cylinders growing', ' °F', 1, 'A dirty injector nozzle or an induction leak is typical.');
    cmp('cruise_volts', 0.3, 0.6, 'Bus voltage lower than usual', ' V', -1, 'Watch the alternator and regulator.');
    for (let c = 0; c < 4; c++) {
      const v = last.cruise_cht[c], bv = med(base.map(m => m.cruise_cht[c])), others = avg([0, 1, 2, 3].filter(j => j !== c).map(j => (last.cruise_cht[j] ?? 0) - (med(base.map(m => m.cruise_cht[j])) ?? 0)));
      if (v != null && bv != null && v - bv - (others || 0) > 20) add('watch', `Cylinder ${c + 1} CHT rising`, `${v} °F in cruise vs ${r1(bv)} °F usual, more than the other cylinders. Check that cylinder's baffles, injector and compression.`, last);
      const e = last.cruise_egt[c], be = med(base.map(m => m.cruise_egt[c])), oe = avg([0, 1, 2, 3].filter(j => j !== c).map(j => (last.cruise_egt[j] ?? 0) - (med(base.map(m => m.cruise_egt[j])) ?? 0)));
      if (e != null && be != null && Math.abs(e - be - (oe || 0)) > 50) add('watch', `Cylinder ${c + 1} EGT changed`, `${e} °F in cruise vs ${r1(be)} °F usual, ${e - be - (oe || 0) > 0 ? 'hotter' : 'cooler'} than the other cylinders' change. Check the injector nozzle, intake gasket and plugs.`, last);
    }
    // slow drifts over the last 10 flights
    const recent = M.slice(-10);
    const so = slope(recent.map(m => m.cruise_oilP)); if (so != null && so < -0.7) add('watch', 'Oil pressure drifting down', `About ${r1(-so)} psi lower per flight over the last ${recent.length} flights.`, last);
    const st = slope(recent.map(m => m.cruise_oilT)); if (st != null && st > 1.5) add('watch', 'Oil temperature drifting up', `About ${r1(st)} °F higher per flight over the last ${recent.length} flights.`, last);
  } else add('info', 'Not enough flights for trends yet', `Trends compare each flight with the ones before it. ${M.length} flight${M.length === 1 ? '' : 's'} stored; trends start at 3.`, null);
  const order = { alert: 0, watch: 1, info: 2 };
  F.sort((a, b) => order[a.level] - order[b.level]);
  return { computed_at: new Date().toISOString(), flights: M.length, findings: F, metrics: M.slice(-30) };
}
