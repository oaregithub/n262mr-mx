#!/usr/bin/env python3
"""Build migrations/0004_compliance.sql from tools/compliance_2026.json (Compliance Record tab, Dec 2026)."""
import json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
d = json.loads((root / 'tools/compliance_2026.json').read_text())
q = lambda v: 'NULL' if v in (None, '') else "'" + str(v).replace("'", "''") + "'"
out = ["""CREATE TABLE IF NOT EXISTS compliance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT, doc_id TEXT NOT NULL, date_posted TEXT, applies_to TEXT, subject TEXT, summary TEXT, link TEXT,
  applies TEXT, status TEXT, recurring INTEGER DEFAULT 0,
  date_complied TEXT, tach REAL, method TEXT, logbook_ref TEXT, performed_by TEXT, what_to_check TEXT,
  source TEXT, reviewed_at TEXT, reviewed_by TEXT, updated_at TEXT, updated_by TEXT);""",
"INSERT OR REPLACE INTO settings (key, value, updated_at, updated_by) VALUES ('compliance_last_review', '2026-12-01', '2026-12-20T00:00:00Z', 'import');"]
for r in d['rows']:
    rec = 1 if 'recurring' in r.get('status', '').lower() else 0
    src = 'MT' if r['doc'].startswith('MT') else 'Superior' if 'Superior' in r['doc'] else 'FAA' if r['type'] == 'AD' else "Van's"
    vals = [r['type'], r['doc'], r.get('posted'), r.get('applies_to'), r.get('subject'), r.get('summary'), r.get('link'),
            r.get('applies'), r.get('status'), rec, r.get('complied'), r.get('method'), r.get('logref'), r.get('by'), r.get('check'),
            src, '2026-12-01', 'import']
    out.append('INSERT INTO compliance (type, doc_id, date_posted, applies_to, subject, summary, link, applies, status, recurring, date_complied, method, logbook_ref, performed_by, what_to_check, source, reviewed_at, reviewed_by) VALUES (' + ', '.join(str(v) if isinstance(v, int) else q(v) for v in vals) + ');')
(root / 'migrations/0004_compliance.sql').write_text('\n'.join(out) + '\n')
print(len(d['rows']), 'rows', sum('recurring' in r.get('status','').lower() for r in d['rows']), 'recurring')
