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

## Roadmap

- **`v0.0` (Current):** Cloudflare Workers hosting, static asset pipeline, PWA shell, live `/api/status`, daily cron skeleton.
- **`v0.1`:** Two-player party setup + Cloudflare D1 SQLite persistence + encrypted BYOK settings vault.
- **`v0.2`:** Google Drive bridge for Obsidian vaults, Google Docs, and Google Sheets quest tracking.
- **`v0.3`:** Hevy workouts, nutrition/health bridge, and Google AI Studio (Gemini) structured JSON quest judge (+ OpenAI/Ollama presets).
- **`v0.4`:** ComfyUI pre-generated pixel-art armor sets, paper-doll layering, crafting materials, and weekly co-op raid bosses.
