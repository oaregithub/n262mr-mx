CREATE TABLE IF NOT EXISTS docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT, title TEXT NOT NULL, doc_date TEXT, notes TEXT,
  r2_key TEXT NOT NULL, filename TEXT, content_type TEXT, size INTEGER,
  created_at TEXT, created_by TEXT);
