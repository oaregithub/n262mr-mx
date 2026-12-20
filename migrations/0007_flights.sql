CREATE TABLE IF NOT EXISTS flights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  start_utc TEXT NOT NULL UNIQUE, end_utc TEXT, date TEXT,
  duration_min REAL, air_min REAL, hobbs_start REAL, hobbs_end REAL,
  summary TEXT, track TEXT, series TEXT, notes TEXT,
  created_at TEXT, created_by TEXT);
