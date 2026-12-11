# Planning Documentation Index

Status: Living Design Blueprint • Live Starter Host: Cloudflare Workers • Repo: `BloodSkyVenerable/game-task-tracker`

This directory holds the four core planning documents defining Game Task Tracker from our 2-player v0.1 build through open-source v1.0 release. Each document is also mirrored as a formatted Google Doc inside the project's Google Drive folder (`game_task_tracker/`).

---

## Documents

| # | Document | Covers | Status |
| :---: | :--- | :--- | :--- |
| **01** | [Game Design & RPG Mechanics](https://github.com/BloodSkyVenerable/game-task-tracker/blob/main/docs/01-game-design-doc.md) | 6 Core Stats, Obsidian Zettelkasten Skill Book, Hardcore HP & Fallen penalties, Stat-Driven Weekly Challenges (Co-op & PvP), Pure Cosmetics economy | Locked |
| **02** | [Integrations & BYOK AI Judge Spec](https://github.com/BloodSkyVenerable/game-task-tracker/blob/main/docs/02-integrations-and-ai-spec.md) | Unified Connector Adapter, Notion (`data_source_id`), Obsidian via Drive, Docs/Sheets, Hevy/Strava, iOS+Android Health Bridge, Gemini BYOK Router | **1 Open Decision** |
| **03** | [System Architecture & D1 Schema](https://github.com/BloodSkyVenerable/game-task-tracker/blob/main/docs/03-architecture-and-d1-schema.md) | Cloudflare Workers + D1 + Cron, Google OAuth + Party Invite Code, AES-GCM-256 BYOK Vault, Complete SQL DDL, Daily Sync Pipeline | Locked |
| **04** | [ComfyUI Pixel-Art Asset Pipeline](https://github.com/BloodSkyVenerable/game-task-tracker/blob/main/docs/04-comfyui-asset-pipeline.md) | Offline PC ComfyUI pipeline, `manifest.json` contract, pixel-grid cleanup & palette specs, per-release art drop checklist | **1 Open Decision** |

---

## Summary of Locked Decisions vs. Open Decisions

**Locked Decisions:**
- **Hosting & Client:** Cloudflare Workers + Static Assets + D1 SQLite + `06:00 UTC` Daily Cron Trigger serving a cross-platform mobile/desktop PWA.
- **Auth & Party:** Google Sign-In (OAuth 2.0) + Party Invite Code (one Google Cloud setup in Testing mode covers both login and Drive access).
- **Notion vs. Obsidian:** Notion handles actionable Quests & Daily commitments; Obsidian (via Drive) functions as every class's Zettelkasten **Skill Book / Grimoire**.
- **RPG Core:** 6 Stats (`STR`, `END`, `VIT`, `INT`, `WIS`, `DIS`), Pure Cosmetics Only (zero gear stat boosts), Hardcore HP penalties at 0 HP (Gold & Weekly Challenge setback, never deleting owned items/levels), and Stat-Driven Co-op / PvP Weekly Challenges.
- **Art Production:** Pre-generated on your PC using ComfyUI and shipped per release.

**Remaining Open Decisions (Ready to Decide Next):**
1. **AI Scoring Mode** *(in Doc 02)*: Hybrid Deterministic + AI Caps *(recommended)* vs. Unified Daily AI Review vs. Manual Difficulty Tags + AI Audit.
2. **Character Rendering Format** *(in Doc 04)*: Layered 2D Paper-Doll + Icons *(recommended)* vs. Layered Paper-Doll Only vs. Complete Outfit Sprites / Character Cards.
