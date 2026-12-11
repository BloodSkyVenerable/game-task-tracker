# 02 — Integrations & BYOK AI Judge Spec

Status: Draft • Scope: v0.2–v0.3 • Model: Bring Your Own Key (BYOK) • Sync: Daily Cron + Manual Trigger

**Design Anchor:** Every external app plugs into one modular adapter interface that emits normalized, deduplicated events. Notion supplies quests and deadlines, Obsidian on Google Drive supplies Zettelkasten Skill Book notes, Hevy/Strava/Health bridges supply training and nutrition, and your own AI API key evaluates qualitative work.

---

## Unified Connector Architecture

Because you and your friend use both iOS and Android—and open-source users will swap in their own preferred apps—the backend treats every external service as an interchangeable `ConnectorAdapter`. During either the `06:00 UTC` daily Cron run or a manual **Sync Now** click, each enabled adapter pulls incremental changes since its stored cursor and emits normalized `ActivityEvent` or `KnowledgeArtifact` records.

```typescript
export type RpgStat = "STR" | "END" | "VIT" | "INT" | "WIS" | "DIS";

export interface ActivityEvent {
  externalId: string;        // Unique per-source ID to guarantee idempotency
  source: "notion" | "obsidian_drive" | "google_docs" | "google_sheets" | "hevy" | "strava" | "health_webhook" | "manual";
  occurredAtIso: string;     // ISO-8601 UTC timestamp
  title: string;
  details: string;           // Compact text summary or note excerpt for AI review
  primaryStat: RpgStat;
  secondaryStat?: RpgStat;
  metrics: {
    durationMin?: number;
    volumeKg?: number;
    setsCount?: number;
    calories?: number;
    proteinGrams?: number;
    wordCountDelta?: number;
    wikilinksAdded?: number;
  };
  scoringMode: "deterministic" | "ai_evaluated";
}
```

Every record is keyed in D1 by `(user_id, source, external_id)` so re-running a sync never double-awards XP or Gold. Additionally, separating **metrics** from **qualitative details** lets numeric workouts evaluate deterministically in code while open-ended quests and notes pass cleanly to the BYOK AI provider.

---

## Connector Specifications

Each integration below runs server-side inside the Cloudflare Worker using the player's own encrypted credentials or OAuth tokens stored in D1.

### 1. Notion Connector (Quests, Dailies & Projects)

Notion serves as the structured **Quest & Habit Board** for both daily commitments (which drive Hardcore HP checks) and multi-step project tasks (such as CS milestones). Players create a free **Internal Connection** inside their Notion workspace, copy the Integration Secret, and share only their Quest Database with that connection—keeping the rest of their Notion private.

**Critical API Detail (Notion 2025-09-03+ Spec):** Since Notion's multi-source database update, querying rows requires the `data_source_id` rather than the raw URL `database_id`, using header `Notion-Version: 2026-12-01` (or `2025-09-03`+). During setup, the Worker accepts a database link, calls `GET /v1/databases/{database_id}` once to extract `data_sources[0].id`, and queries `POST /v1/data_sources/{data_source_id}/query` filtered by `last_edited_time` on every daily sync.

| Notion Property | Recommended Type | Purpose in Game Task Tracker |
| :--- | :--- | :--- |
| **Name** | Title | Quest title displayed in feed and sent to AI Judge |
| **Status** | Status (`Todo`, `Doing`, `Done`, `Rest`) | `Done` awards XP/Gold; due `Todo` items past deadline trigger HP damage |
| **Quest Type** | Select (`Daily`, `Sprint`, `Boss`, `Side`) | Distinguishes Hardcore daily obligations from optional side quests |
| **Target Stat** | Select (`STR`, `END`, `VIT`, `INT`, `WIS`, `DIS`) | Routes XP and Weekly Challenge points to the right stat |
| **Due Date** | Date | Determines daily deadline checks in the player's local timezone |
| **Difficulty** | Select (`Trivial`, `Easy`, `Medium`, `Hard`, `Epic`) | Optional user hint (audited by AI if AI Audit mode is chosen) |

Using a dedicated Notion database template makes onboarding a friend or open-source user take under three minutes while requiring zero paid Notion plan.

### 2. Obsidian + Google Drive Connector (Zettelkasten Skill Book)

Obsidian vaults stay 100% local on your devices and sync via Google Drive (using Google Drive for Desktop on PC/Mac or DriveSync/FolderSync on Android/iOS). Rather than downloading an entire vault on every sync, the Worker requests Google Drive's `changes.list` API using a saved `pageToken` and inspects only `.md` files inside the player's configured vault folder that changed since the last run.

1. **Frontmatter & Tag Parsing:** Extracts YAML `type` (`fleeting`, `literature`, `permanent`, `moc`), `domain`/`skill` (for example `cs`, `fitness`, `math`), and `#quest` or `#permanent` tags.
2. **Graph & Depth Signals:** Counts non-whitespace word additions, outbound `[[wikilinks]]`, and backlinks to verify genuine Zettelkasten synthesis rather than empty stub creation.
3. **Privacy-Respecting Ingestion:** Only sends the note title, metadata, headings, and capped summary excerpt (for example, up to 1,200 characters) to the AI Judge—never uploading private personal journals unless explicitly placed in the watched Skill Book path.

### 3. Google Docs, Sheets & Drive Deliverables Connector

For coursework, design specs, or structured spreadsheets outside Obsidian, players can point the connector at one or more watched Google Drive folders or specific file IDs:

- **Google Docs:** Exported as `text/plain` via Drive API (`files.export`), hashed and diffed by character/word count against the previous snapshot so writing sessions (`+500 words`, `+1,000 words`) count as concrete `INT` or `WIS` progress.
- **Google Sheets:** Exported as `text/csv` via Drive API, watching a specific sheet tab or summary row (for custom habit tables, study trackers, or manual calorie spreadsheets) for completed cells since the last sync.

### 4. Weightlifting & Training Connectors (Hevy + Strava + CSV)

Because fitness apps vary per person, the training connector supports multiple adapters that normalize into identical `STR` and `END` events:

- **Hevy (Primary Strength Adapter):** Uses the official Hevy REST API (`developers.hevy.com`) and optional webhooks to pull workouts, sets, reps, and total volume lifted. **Constraint:** Hevy's developer API key requires **Hevy Pro**; players on the free tier can export a Hevy CSV weekly or log strength sessions inside Notion.
- **Strava (Cross-Device Cardio Hub):** Uses Strava's free OAuth API to ingest runs, rides, swims, and Apple Watch / Garmin / WearOS workouts synced through Strava.
- **Unified Training Normalization:** Deterministic rules compute effort cleanly (`setsCount`, `volumeKg`, `durationMin`, and new personal records) without burning AI tokens.

### 5. Calorie & Nutrition Connectors (iOS + Android)

Most mainstream calorie apps (**MyFitnessPal, Cronometer, MacroFactor, Lose It!**) do not provide free open diary APIs for indie apps. To keep iOS and Android both smooth without building native mobile apps, the tracker uses a three-tier bridge strategy:

1. **Mobile Health Webhook Bridge (Recommended):** Calorie apps automatically write daily nutrition totals to **Apple Health** (iOS) or **Health Connect** (Android). Lightweight off-the-shelf bridge apps (such as *Health Auto Export* / *Health Webhook* on iOS, or *HC Webhook* on Android) POST clean daily JSON totals (`calories`, `protein_g`, `carbs_g`, `fat_g`, `steps`, `sleep_hours`) to our Worker endpoint `POST /api/webhooks/health` authenticated with a per-user secret token.
2. **FatSecret API (Optional):** For players who specifically use FatSecret and obtain API credentials, direct diary polling can plug into the same `NutritionAdapter`.
3. **AI Quick-Log & Google Sheets Fallback:** Players can log a rough meal description in Notion or the web app (`"3 eggs, oats, whey shake"`) and let their AI API estimate calories/protein, or sync a simple Google Sheet.

---

## BYOK AI Provider Router (Google AI Studio + Custom Presets)

The AI layer evaluates qualitative tasks (Notion quests, Obsidian Zettelkasten notes, Google Docs milestones), assigns fair stat/XP tiers, blocks obvious low-effort cheesing, and writes short RPG quest flavor.

- **Default Provider — Google AI Studio (Gemini API):** Uses `gemini-3.8-flash` or `gemini-3.5-flash-lite` (or current Flash model preset) with native **Structured Outputs (JSON Schema)** so responses strictly match our parser schema every time. Note that Google AI Studio's free tier requires no credit card and works well for a 2-player daily batch (just keep in mind lower RPM limits and that Google may use unpaid-tier prompts to improve models, whereas Pay-As-You-Go costs pennies per month with private data terms).
- **Custom OpenAI-Compatible & Multi-Vendor Presets:** Any player can switch presets in Settings to **OpenAI**, **Anthropic**, **OpenRouter**, **Groq**, or a self-hosted tunnel to **Ollama**, with customizable Base URL, Model ID, and System Prompt rubric.

**Strict Structured JSON Output Contract:**

```json
{
  "evaluations": [
    {
      "externalId": "obsidian_note_98a1",
      "accepted": true,
      "primaryStat": "WIS",
      "difficultyTier": "medium",
      "awardedXp": 75,
      "awardedGold": 30,
      "challengePoints": 15,
      "reasoning": "Atomic note distilling consistent hashing with 3 valid wikilinks to existing distributed systems notes."
    }
  ],
  "dailyRecap": "Solid focus day: your Grimoire grew by 2 linked pages while keeping your streak intact."
}
```

**Anti-Cheat & Cost Guardrails:** Deterministic hard caps inside Worker code enforce maximum daily AI-awarded XP per stat (for example, max `250 XP/day` from Obsidian notes and max `300 XP/day` from Notion quests), guaranteeing no prompt hallucination or prompt injection inside a note can award `999,999 XP`.

---

## `[OPEN DECISION]` — AI Scoring Mode

You noted that you haven't decided how AI scoring should behave day-to-day. Below are the three clean architectures we can implement in `v0.3`; whichever option you pick keeps the exact same D1 schema and adapter pipeline.

| Criterion | Option 1: Hybrid Scoring + Daily Caps *(Recommended)* | Option 2: Unified Daily AI Review | Option 3: Manual Difficulty Tags + AI Audit |
| :--- | :--- | :--- | :--- |
| **How Numeric Tasks Score (Hevy, Calories, Cardio)** | **100% deterministic code formulas** (consistent, zero AI cost, ungameable) | Bundled into one daily AI prompt alongside notes & tasks | Deterministic code formulas |
| **How Qualitative Tasks Score (Notion, Obsidian, Docs)** | **BYOK AI** picks difficulty tier (`trivial` → `epic`) using strict rubric + hard daily caps | **BYOK AI** grades the entire day holistically in one JSON call | Player selects `Easy` / `Med` / `Hard` in Notion; AI only flags suspicious/inflated logs |
| **API Calls & Free-Tier Fit** | 1 batched call per player per day (~1,000–2,000 tokens/day) | 1 call per player per day (~2,000–3,500 tokens/day) | Minimal (0–1 call/day, lowest token use) |
| **Fairness Between 2 Players** | **Highest** — identical lifting/macro math for both players; AI only scores messy tasks | Good, though AI mood/wording can shift workout XP slightly day to day | High if both players tag honestly; relies on self-discipline |
| **Best Fit If You Want...** | Predictable RPG math + smart grading for Zettelkasten & CS projects | Deepest "AI Game Master" daily story report covering everything | Fastest/cheapest setup that still prevents cheesing |

**Next Decision Needed:** Pick **Option 1**, **Option 2**, or **Option 3** (or a hybrid tweak) before we begin coding `v0.3`.
