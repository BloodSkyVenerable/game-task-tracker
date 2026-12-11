# Game Task Tracker

An open-source, **Bring-Your-Own-Key (BYOK)** RPG quest tracker that turns Obsidian notes (via Google Drive), Google Docs/Sheets, strength workouts (Hevy), and calorie/nutrition logs into a cooperative & competitive pixel-art RPG for two players (and friends) — hosted for **\$0/month on Cloudflare Workers**.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/BloodSkyVenerable/game-task-tracker)

---

## Current Status: `v0.0.1` (Starter Host Live)

Right now this repo ships the foundational **Cloudflare Workers + Static Assets + Daily Cron** shell:
- Mobile-first **PWA website** (`public/`) ready to install on iOS, Android, and desktop.
- Live Worker API endpoints (`/api/health`, `/api/status`) with Cloudflare edge telemetry.
- Daily scheduled sync skeleton (`0 6 * * *` UTC) via Cloudflare Cron Triggers.
- Interactive two-player party & weekly raid boss UI preview.

---

## Host This Right Now on Cloudflare (\$0 Free Tier)

You can connect this GitHub repo directly to Cloudflare so it goes live in ~60 seconds and **auto-deploys on every push to `main`**:

1. Sign in to [dash.cloudflare.com](https://dash.cloudflare.com) (free account, no card required for Workers Free).
2. Open **Workers & Pages** → **Create** → **Import a repository** (connect your GitHub account) and select **`BloodSkyVenerable/game-task-tracker`**.
3. Configure build settings:
   - **Branch:** `main`
   - **Build command:** *(leave blank, or `npm run typecheck`)*
   - **Deploy command:** `npx wrangler deploy`
4. Click **Deploy**. Your site will be live at `https://game-task-tracker.<your-subdomain>.workers.dev` and automatically re-deploys whenever new features are pushed.

### Install on Your Phone (No App Store Needed)
Once your `workers.dev` URL is live:
- **iOS (Safari):** Open the URL → tap **Share** → **Add to Home Screen**.
- **Android (Chrome):** Open the URL → tap **Menu (⋮)** → **Install app** / **Add to Home screen**.

---

## Local Development

```bash
npm install
npm run dev        # Runs local Cloudflare Worker + Static Assets + Cron test endpoint
npm run check      # Type-checks TypeScript and validates wrangler.jsonc bundle
```

To test the daily cron handler locally:

```bash
npx wrangler dev --test-scheduled
# In another terminal:
curl "http://127.0.0.1:8787/__scheduled?cron=0+6+*+*+*"
```

---

## Planning Documentation

Design specs live in [`docs/`](docs/README.md) and are synced to the project's Google Drive folder:
- [01 — Game Design & RPG Mechanics](docs/01-game-design-doc.md)
- [02 — Integrations & BYOK AI Judge Spec](docs/02-integrations-and-ai-spec.md)
- [03 — System Architecture & Cloudflare D1 Schema](docs/03-architecture-and-d1-schema.md)
- [04 — ComfyUI Pixel-Art Asset Pipeline](docs/04-comfyui-asset-pipeline.md)

---

## Roadmap

- **`v0.0` (Current):** Cloudflare Workers hosting, static asset pipeline, PWA shell, live `/api/status`, daily cron skeleton.
- **`v0.1`:** Google Sign-In (OAuth) + Party Invite Code + Cloudflare D1 SQLite persistence + encrypted BYOK settings vault + Hardcore HP & Stat-Driven Weekly Challenges.
- **`v0.2`:** Notion Quest Board (`data_source_id`) + Obsidian Zettelkasten Skill Book (via Google Drive) + Google Docs/Sheets connectors.
- **`v0.3`:** Hevy/Strava workouts, iOS/Android nutrition & health bridge, and Google AI Studio (Gemini) structured JSON quest evaluation (+ OpenAI/Ollama presets).
- **`v0.4`:** ComfyUI pre-generated pixel-art pure cosmetics, unlock progression, and release asset packs.
