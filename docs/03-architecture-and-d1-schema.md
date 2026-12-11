# 03 — System Architecture, Auth & Cloudflare D1 Schema

Status: Draft • Scope: v0.1–v1.0 • Runtime: Cloudflare Workers + D1 + Cron Triggers • Client: Mobile-First PWA

**Design Anchor:** One lightweight TypeScript Worker serves the PWA frontend, REST API, webhook receiver, and daily `06:00 UTC` sync job from a single Cloudflare account at zero monthly cost—while cleanly separating secrets and storage so any friend group can fork and self-host.

---

## High-Level Cloudflare Architecture

Rather than splitting the frontend, backend, database, and cron scheduler across multiple cloud providers, Game Task Tracker runs as a unified Cloudflare Worker application:

- **Static PWA (`env.ASSETS`):** Serves `public/` HTML, CSS, Vanilla JS (or bundled TypeScript), `manifest.webmanifest`, and pre-rendered pixel-art cosmetic packs straight from Cloudflare's global edge cache with `run_worker_first: ["/api/*"]`.
- **Worker API (`/api/*`):** Handles Google OAuth sign-in, party creation/joining, encrypted BYOK credential management, character & challenge queries, manual syncs, and incoming health/workout webhooks.
- **Cloudflare D1 (`env.DB`):** Managed SQLite database storing players, encrypted connector credentials, activity logs, Zettelkasten Skill Book entries, HP history, and weekly stat challenges.
- **Cron Trigger (`0 6 * * *` UTC):** Fires once per day to sync all active players, evaluate pending quests via BYOK AI, update Hardcore HP, and advance Weekly Challenge totals.

For a 2-player party over an entire year, total D1 storage sits around **2–10 MB** (against a 500 MB free-tier limit per database), daily Worker requests stay under **200/day** (against 100,000/day free), and D1 row reads/writes stay well inside free daily quotas—leaving huge headroom without pausing for inactivity.

---

## Authentication & Party Flow (Google OAuth + Invite Code)

You selected **Google Sign-In (OAuth 2.0) + Party Invite Code** because one Google Cloud OAuth setup handles both web authentication and read-only Google Drive / Docs / Sheets access without separate login passwords.

**How Self-Hosted Open-Source Auth Works Without App Verification Headaches:**

1. Each self-hoster (starting with you for your 2-player party) creates a free Google Cloud project, enables the **Google Drive API**, and configures an **OAuth Consent Screen** in **Testing** mode—simply adding your email and your friend's email as Test Users (supports up to 100 test users with zero public app review or CASA security audit).
2. Clicking **Sign in with Google** in the PWA redirects to Google asking for `openid email profile` plus `https://www.googleapis.com/auth/drive.readonly` (and optional `offline` access so a refresh token lets the daily `06:00 UTC` cron read Obsidian/Docs while you sleep).
3. On callback (`/api/auth/google/callback`), the Worker exchanges the authorization code, encrypts and stores the Google refresh token in D1 (`user_connections`), creates a session row in `sessions`, and sets an `HttpOnly`, `Secure`, `SameSite=Lax` session cookie.
4. **Joining a Party:** The first player creates a party and receives a short invite code (for example `IRON-7429`); the second player signs in with Google, enters the invite code once, and both characters immediately appear side-by-side on the shared ledger.

To keep setup smooth for open-source contributors, the Worker reads `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` strictly from Cloudflare Worker Secrets rather than hardcoding anything in git.

---

## BYOK Secret Encryption at Rest

Because each player brings their own API keys (**Google AI Studio / Gemini**, **Notion**, **Hevy**, **Strava**, or **Apple Health / Health Connect** webhook tokens), raw secrets are **never** stored in plaintext inside D1 and **never** sent back to the browser once saved.

- **Encryption Primitive:** Uses Web Crypto API (`crypto.subtle`) AES-GCM-256 with a unique random 96-bit IV per secret, keyed by a 32-byte Worker Secret named `APP_ENCRYPTION_KEY` (generated via `openssl rand -hex 32`).
- **Write-Only UI Pattern:** When a user pastes a key in Settings, `PUT /api/connections/:provider` validates the key against a lightweight test endpoint (when possible), encrypts `{ iv, ciphertext }`, saves only a masked tail preview (for example `...a9F2`) in D1, and returns `configured: true`.
- **Health Webhook Tokens:** For Apple Health / Android Health Connect bridges, the Worker generates a per-user random Bearer secret stored hashed/encrypted so mobile shortcut webhooks can POST nutrition JSON to `/api/webhooks/health` safely without user cookies.

---

## Complete Cloudflare D1 SQLite Schema

The schema below supports 2-player parties, multi-party open-source installs, all six RPG stats, Zettelkasten Skill Book chapters, Hardcore HP ledgers, stat-driven weekly challenges, and pure cosmetic inventories. Before coding `v0.1`, this DDL will live cleanly in `migrations/0001_initial.sql`.

```sql
CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  invite_code TEXT NOT NULL UNIQUE,
  created_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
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
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,             -- 'google_drive' | 'notion' | 'hevy' | 'strava' | 'health_webhook' | 'ai_provider'
  status TEXT NOT NULL DEFAULT 'active',
  encrypted_secrets TEXT NOT NULL,    -- AES-GCM-256 JSON payload
  config_json TEXT NOT NULL,          -- Non-secret config: folder IDs, Notion data_source_id, AI model preset, etc.
  sync_cursor TEXT,                   -- Drive changes pageToken, last sync ISO timestamp, etc.
  last_synced_at TEXT,
  last_error TEXT,
  UNIQUE(user_id, provider)
);

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL,               -- 'notion' | 'obsidian_drive' | 'google_docs' | 'hevy' | 'health_webhook' | 'manual'
  external_id TEXT NOT NULL,
  occurred_on TEXT NOT NULL,          -- YYYY-MM-DD in player's timezone
  title TEXT NOT NULL,
  primary_stat TEXT NOT NULL,         -- 'STR' | 'END' | 'VIT' | 'INT' | 'WIS' | 'DIS'
  secondary_stat TEXT,
  scoring_mode TEXT NOT NULL,         -- 'deterministic' | 'ai_evaluated'
  xp_awarded INTEGER NOT NULL DEFAULT 0,
  gold_awarded INTEGER NOT NULL DEFAULT 0,
  challenge_points INTEGER NOT NULL DEFAULT 0,
  ai_reasoning TEXT,
  raw_metrics_json TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, source, external_id)
);

CREATE TABLE IF NOT EXISTS skill_book_notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  drive_file_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  title TEXT NOT NULL,
  note_type TEXT NOT NULL,            -- 'fleeting' | 'literature' | 'permanent' | 'moc'
  domain TEXT NOT NULL DEFAULT 'general',
  word_count INTEGER NOT NULL DEFAULT 0,
  wikilinks_count INTEGER NOT NULL DEFAULT 0,
  mastery_xp INTEGER NOT NULL DEFAULT 0,
  last_modified_at TEXT NOT NULL,
  UNIQUE(user_id, drive_file_id)
);

CREATE TABLE IF NOT EXISTS weekly_challenges (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,           -- YYYY-MM-DD (Monday)
  week_end TEXT NOT NULL,             -- YYYY-MM-DD (Sunday)
  mode TEXT NOT NULL,                 -- 'coop' | 'pvp'
  title TEXT NOT NULL,
  target_stats_json TEXT NOT NULL,    -- e.g. '["INT","DIS"]'
  target_points INTEGER NOT NULL,
  gold_wager INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'won' | 'failed' | 'settled'
  winner_user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS challenge_contributions (
  id TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL REFERENCES weekly_challenges(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  points INTEGER NOT NULL DEFAULT 0,
  penalty_points INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(challenge_id, user_id)
);

CREATE TABLE IF NOT EXISTS hp_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_date TEXT NOT NULL,           -- YYYY-MM-DD evaluated
  delta_hp INTEGER NOT NULL,
  reason TEXT NOT NULL,               -- 'missed_daily' | 'ghost_day' | 'vit_recovery' | 'potion' | 'fallen_penalty' | 'rest_grace'
  hp_after INTEGER NOT NULL,
  gold_lost INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cosmetics_catalog (
  id TEXT PRIMARY KEY,
  slot TEXT NOT NULL,                 -- 'background' | 'back_cape' | 'legs' | 'chest' | 'head_helm' | 'weapon_main' | 'offhand_tome' | 'full_outfit'
  name TEXT NOT NULL,
  rarity TEXT NOT NULL,               -- 'common' | 'rare' | 'epic' | 'legendary'
  price_gold INTEGER NOT NULL DEFAULT 0,
  unlock_rule_json TEXT,              -- Optional achievement rule (e.g. min STR or Grimoire chapter)
  asset_path TEXT NOT NULL,
  z_index INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_inventory (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cosmetic_id TEXT NOT NULL REFERENCES cosmetics_catalog(id),
  is_equipped INTEGER NOT NULL DEFAULT 0,
  unlocked_at TEXT NOT NULL,
  UNIQUE(user_id, cosmetic_id)
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trigger_type TEXT NOT NULL,         -- 'cron' | 'manual' | 'webhook'
  status TEXT NOT NULL,               -- 'ok' | 'partial' | 'error'
  events_ingested INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_activities_user_date ON activities(user_id, occurred_on);
CREATE INDEX IF NOT EXISTS idx_hp_ledger_user_date ON hp_ledger(user_id, event_date);
CREATE INDEX IF NOT EXISTS idx_challenges_party_status ON weekly_challenges(party_id, status);
```

Notice how `activities` enforces a strict `UNIQUE(user_id, source, external_id)` constraint while `user_inventory` stores pure visual ownership with zero stat-modifier columns. Keeping schema constraints tight at the database layer prevents subtle bugs like duplicate XP payouts when a player manually triggers sync multiple times in one day.

---

## Daily Auto-Sync & Execution Pipeline

When the Cloudflare Cron Trigger fires at `06:00 UTC` (or a player clicks **Sync Now**), the Worker executes a deterministic, fault-isolated pipeline per user:

1. **Refresh & Decrypt Credentials:** Load enabled `user_connections`, decrypt tokens in memory via `APP_ENCRYPTION_KEY`, and refresh Google OAuth access tokens if expired.
2. **Fetch Incremental Updates (Connector Isolation):** Call Notion, Google Drive (Obsidian + Docs/Sheets), Hevy, and Strava concurrently inside `Promise.allSettled()` so one temporary API timeout never blocks the other connectors.
3. **Deterministic Scoring Pass:** Score numeric workout and health events (`Hevy`, `Strava`, `health_webhook`) immediately in TypeScript and check if any previous-day Notion `Daily` commitments missed their deadline.
4. **Batched BYOK AI Evaluation:** Bundle all newly completed qualitative items (`Notion`, `Obsidian`, `Google Docs`) into **one single structured JSON call** to the player's configured AI provider (minimizing latency, subrequests, and API quota usage).
5. **Apply D1 Transaction:** Upsert `activities` and `skill_book_notes`, apply daily Hardcore HP updates into `hp_ledger` (including 0-HP Fallen checks), increment player stats/XP/Gold, advance `challenge_contributions`, and update `sync_cursor` + `sync_runs`.

Because Cloudflare Workers Free limits external subrequests per invocation (50 subrequests on Free), batching AI calls and using Drive `changes.list` cursors ensures a normal 2-player daily sync uses fewer than 15 subrequests total.

---

## Open-Source Self-Hosting & Portability

Any open-source user can deploy their own private party instance in under five minutes by clicking **Deploy to Cloudflare** in the GitHub repository, creating a D1 database, pasting `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `APP_ENCRYPTION_KEY` in Cloudflare Secrets, and running `npx wrangler d1 migrations apply DB --remote`. Furthermore, by wrapping D1 queries inside a small TypeScript repository interface (`src/db/`), adding an optional Node/Docker + local `better-sqlite3` runtime later remains straightforward without rewriting RPG or connector logic.
