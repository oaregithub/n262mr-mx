CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT, updated_by TEXT);
CREATE TABLE IF NOT EXISTS due_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item TEXT NOT NULL, category TEXT, source TEXT,
  interval_months INTEGER, interval_hours REAL,
  last_date TEXT, last_tach REAL,
  fixed_next_date TEXT,
  notes TEXT, sort INTEGER DEFAULT 0,
  updated_at TEXT, updated_by TEXT
);
CREATE TABLE IF NOT EXISTS squawks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, detail TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  grounding INTEGER DEFAULT 0,
  created_at TEXT, created_by TEXT,
  closed_at TEXT, closed_by TEXT, resolution TEXT, job_id INTEGER
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide TEXT, title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  opened_at TEXT, opened_by TEXT,
  closed_at TEXT, closed_by TEXT,
  tach_start REAL, tach_end REAL,
  summary TEXT, logbook_text TEXT
);
CREATE TABLE IF NOT EXISTS job_items (
  job_id INTEGER NOT NULL, step_id TEXT NOT NULL,
  result TEXT, note TEXT, data TEXT,
  updated_at TEXT, updated_by TEXT,
  PRIMARY KEY (job_id, step_id)
);
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER, step_id TEXT, squawk_id INTEGER,
  r2_key TEXT NOT NULL, content_type TEXT,
  created_at TEXT, created_by TEXT
);
CREATE TABLE IF NOT EXISTS logbook (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT, tach REAL, book TEXT, text TEXT NOT NULL,
  signed_by TEXT, source TEXT, job_id INTEGER, created_at TEXT
);
