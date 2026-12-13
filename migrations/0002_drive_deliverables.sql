-- Google Docs & Sheets high-water mark snapshots (keeps doc/sheet sync incremental & idempotent)

CREATE TABLE IF NOT EXISTS drive_deliverable_snapshots (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  drive_file_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  title TEXT NOT NULL,
  file_kind TEXT NOT NULL,
  last_word_count INTEGER NOT NULL DEFAULT 0,
  credited_word_count INTEGER NOT NULL DEFAULT 0,
  completed_keys_json TEXT NOT NULL DEFAULT '[]',
  last_modified_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, drive_file_id)
);

CREATE INDEX IF NOT EXISTS idx_drive_deliverables_user
  ON drive_deliverable_snapshots(user_id, file_kind);
