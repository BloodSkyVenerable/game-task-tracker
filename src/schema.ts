export interface SchemaMigration {
  readonly name: string;
  readonly statements: readonly string[];
}

export const MIGRATIONS: readonly SchemaMigration[] = [
  {
    name: "0001_initial.sql",
    statements: [
      `CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  invite_code TEXT NOT NULL UNIQUE,
  created_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
)`,
      `CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  party_id TEXT REFERENCES parties(id),
  timezone TEXT NOT NULL DEFAULT 'UTC',
  class_title TEXT NOT NULL DEFAULT 'Adventurer',
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  gold INTEGER NOT NULL DEFAULT 0,
  hp INTEGER NOT NULL DEFAULT 100,
  max_hp INTEGER NOT NULL DEFAULT 100,
  streak_days INTEGER NOT NULL DEFAULT 0,
  stat_str INTEGER NOT NULL DEFAULT 0,
  stat_end INTEGER NOT NULL DEFAULT 0,
  stat_vit INTEGER NOT NULL DEFAULT 0,
  stat_int INTEGER NOT NULL DEFAULT 0,
  stat_wis INTEGER NOT NULL DEFAULT 0,
  stat_dis INTEGER NOT NULL DEFAULT 0,
  last_potion_at TEXT,
  created_at TEXT NOT NULL
)`,
      `CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
)`,
      `CREATE TABLE IF NOT EXISTS user_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  encrypted_secrets TEXT NOT NULL,
  config_json TEXT NOT NULL,
  sync_cursor TEXT,
  last_synced_at TEXT,
  last_error TEXT,
  UNIQUE(user_id, provider)
)`,
      `CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  occurred_on TEXT NOT NULL,
  title TEXT NOT NULL,
  primary_stat TEXT NOT NULL,
  secondary_stat TEXT,
  scoring_mode TEXT NOT NULL,
  xp_awarded INTEGER NOT NULL DEFAULT 0,
  gold_awarded INTEGER NOT NULL DEFAULT 0,
  challenge_points INTEGER NOT NULL DEFAULT 0,
  ai_reasoning TEXT,
  raw_metrics_json TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, source, external_id)
)`,
      `CREATE TABLE IF NOT EXISTS skill_book_notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  drive_file_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  title TEXT NOT NULL,
  note_type TEXT NOT NULL,
  domain TEXT NOT NULL DEFAULT 'general',
  word_count INTEGER NOT NULL DEFAULT 0,
  wikilinks_count INTEGER NOT NULL DEFAULT 0,
  mastery_xp INTEGER NOT NULL DEFAULT 0,
  last_modified_at TEXT NOT NULL,
  UNIQUE(user_id, drive_file_id)
)`,
      `CREATE TABLE IF NOT EXISTS weekly_challenges (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,
  week_end TEXT NOT NULL,
  mode TEXT NOT NULL,
  title TEXT NOT NULL,
  target_stats_json TEXT NOT NULL,
  target_points INTEGER NOT NULL,
  gold_wager INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  winner_user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
)`,
      `CREATE TABLE IF NOT EXISTS challenge_contributions (
  id TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL REFERENCES weekly_challenges(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  points INTEGER NOT NULL DEFAULT 0,
  penalty_points INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(challenge_id, user_id)
)`,
      `CREATE TABLE IF NOT EXISTS hp_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_date TEXT NOT NULL,
  delta_hp INTEGER NOT NULL,
  reason TEXT NOT NULL,
  hp_after INTEGER NOT NULL,
  gold_lost INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
)`,
      `CREATE TABLE IF NOT EXISTS cosmetics_catalog (
  id TEXT PRIMARY KEY,
  slot TEXT NOT NULL,
  name TEXT NOT NULL,
  rarity TEXT NOT NULL,
  price_gold INTEGER NOT NULL DEFAULT 0,
  unlock_rule_json TEXT,
  asset_path TEXT NOT NULL,
  z_index INTEGER NOT NULL
)`,
      `CREATE TABLE IF NOT EXISTS user_inventory (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cosmetic_id TEXT NOT NULL REFERENCES cosmetics_catalog(id),
  is_equipped INTEGER NOT NULL DEFAULT 0,
  unlocked_at TEXT NOT NULL,
  UNIQUE(user_id, cosmetic_id)
)`,
      `CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trigger_type TEXT NOT NULL,
  status TEXT NOT NULL,
  events_ingested INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
)`,
      `CREATE INDEX IF NOT EXISTS idx_activities_user_date ON activities(user_id, occurred_on)`,
      `CREATE INDEX IF NOT EXISTS idx_hp_ledger_user_date ON hp_ledger(user_id, event_date)`,
      `CREATE INDEX IF NOT EXISTS idx_challenges_party_status ON weekly_challenges(party_id, status)`,
    ],
  },
  {
    name: "0002_drive_deliverables.sql",
    statements: [
      `CREATE TABLE IF NOT EXISTS drive_deliverable_snapshots (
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
)`,
      `CREATE INDEX IF NOT EXISTS idx_drive_deliverables_user ON drive_deliverable_snapshots(user_id, file_kind)`,
    ],
  },
];
