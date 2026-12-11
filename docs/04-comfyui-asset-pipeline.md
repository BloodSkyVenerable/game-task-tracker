# 04 — ComfyUI Pixel-Art Asset Pipeline & Release Contract

Status: Draft • Scope: v0.4+ • Production: Local PC GPU (ComfyUI) • Delivery: GitHub Release Static PNGs

**Design Anchor:** All character art, armor, weapons, icons, and camp scenes are generated offline on your PC via ComfyUI, verified against a strict asset contract, and committed directly into `public/assets/packs/` per release—delivering instant pixel art globally with zero GPU server costs.

---

## Offline PC Asset Factory Philosophy

Running diffusion models inside a live web backend introduces GPU bills, slow wait times, and inconsistent outputs between friends. Instead, treating your local PC + **ComfyUI** as an offline **Art Factory** lets you iterate on prompts, clean up pixels, curate cohesive armor tiers, and ship crisp transparent PNG packs alongside code releases.

- **Goal:** **Versioned Asset Packs** — each release drops a clean folder (such as `public/assets/packs/v0.4-iron-guild/`) plus updated entries in `public/assets/manifest.json` without touching backend logic.
- **Goal:** **Pure Cosmetics Only** — every sprite and icon maps strictly to visual slots and unlock criteria (Gold cost or Stat/Challenge/Grimoire achievement), carrying zero stat multipliers.
- **Non-Goal:** **Runtime AI Image Generation** — players pick from curated release packs rather than triggering live ComfyUI webhooks from the browser.

Because Cloudflare Workers caches static assets across its global CDN, even a library of 300+ pixel-art sprites loads near-instantly on mobile connections.

---

## `[OPEN DECISION]` — Character Rendering Format

You noted that you haven't finalized how characters and armor should render in the UI. This choice directly controls how you build your ComfyUI workflow on your PC, so settling it before generating dozens of assets will save major rework.

| Criterion | Option A: Layered 2D Paper-Doll + Icons *(Recommended)* | Option B: Layered Paper-Doll Only | Option C: Complete Outfit Sprites / Cards |
| :--- | :--- | :--- | :--- |
| **How Cosmetics Display** | Transparent PNG layers stacked in CSS/Canvas (`body` + `legs` + `chest` + `helm` + `weapon`) + crisp `32×32` shop icons | Same stacked transparent PNG layers, reusing scaled layer crops in the shop UI | One full pre-rendered character portrait per armor set (no mixing pieces across sets) |
| **Mix-and-Match Freedom** | **Full** — wear Paladin helm with Scholar cloak and Vanguard blade | **Full** — mix and match every slot | **Limited** — equip complete curated sets (or swap small badge overlays) |
| **ComfyUI Difficulty** | **Medium-Hard** — requires locked base pose + ControlNet/Inpaint masks + strict pixel cleanup so edges align cleanly | **Medium-Hard** — same alignment rules, less icon art to generate | **Easiest & Highest Visual Quality** — ComfyUI shines at whole cohesive character illustrations without joint drift |
| **Art Maintenance Risk** | Needs careful pixel-grid alignment and edge cleanup ("mixels" and 1–2 px drift break seams) | Same seam alignment effort | Zero seam drift; every outfit looks cohesive immediately |
| **Best Fit If You Want...** | Classic RPG dress-up customization + polished inventory thumbnails | RPG paper-doll dress-up with lighter art workload | Fastest high-detail pixel art releases on your PC with minimal manual cleanup |

**Practical Hybrid Tip:** If you love mix-and-match paper dolls (Option A/B) but want to avoid fighting diffusion alignment on tiny `64×64` limbs early on, you can start `v0.4` with **Option C** (complete outfit sprites + background themes + weapon/pet companion stickers next to the character) and upgrade `manifest.json` to **Option A** later without changing the database.

---

## Unified Asset Manifest Contract (`public/assets/manifest.json`)

Regardless of which rendering option you pick above, the web app reads one declarative `public/assets/manifest.json` file. Supporting both `layered` and `full_outfit` entries inside the same contract lets you mix formats or evolve smoothly across releases.

| Layer (`slot`) | Z-Index | Rendering Role | Typical Canvas Anchor |
| :--- | :---: | :--- | :--- |
| `background` | `0` | Camp, Guild Hall, or Dungeon backdrop behind adventurer | Full portrait frame (`256×192` or `320×180`) |
| `back_cape` | `10` | Cloaks, banners, quivers, wing cosmetics | Behind `base_body` shoulders |
| `base_body` | `20` | Neutral idle adventurer silhouette (skin/hair tone variants) | Centered anchor (`128×128`) |
| `legs` | `30` | Greaves, trousers, boots | Lower torso & legs |
| `chest` | `40` | Tunics, robes, plate cuirasses | Upper torso & shoulders |
| `head_helm` | `50` | Hoods, circlets, visored helms | Head & crown |
| `weapon_main` | `60` | Swords, staves, hammers, quills | Right-hand grip anchor |
| `offhand_tome` | `70` | Shields, Zettelkasten grimoires, lanterns | Left-hand grip anchor |
| `pet_companion` | `75` | Pixel owls, foxes, iron golems perched beside character | Ground offset next to `base_body` |
| `full_outfit` | `20` | *(Option C alternative)* Complete single-layer adventurer sprite replacing `base_body`–`offhand_tome` | Centered anchor (`128×128` or `192×192`) |

**Example `manifest.json` Structure:**

```json
{
  "schemaVersion": 1,
  "packVersion": "0.4.0",
  "renderMode": "layered",
  "canvas": { "width": 128, "height": 128 },
  "items": [
    {
      "id": "helm_iron_guild",
      "name": "Iron Guild Barbute",
      "slot": "head_helm",
      "zIndex": 50,
      "rarity": "rare",
      "priceGold": 180,
      "unlockRule": { "minStat": { "stat": "STR", "value": 15 } },
      "spritePath": "/assets/packs/v0.4-iron-guild/helm_iron_guild.png",
      "iconPath": "/assets/packs/v0.4-iron-guild/icons/helm_iron_guild.png",
      "lore": "Forged for adventurers who never skip heavy leg day."
    },
    {
      "id": "tome_zettelkasten_ember",
      "name": "Ember-Bound Grimoire",
      "slot": "offhand_tome",
      "zIndex": 70,
      "rarity": "epic",
      "priceGold": 0,
      "unlockRule": { "grimoireChapters": 2 },
      "spritePath": "/assets/packs/v0.4-iron-guild/tome_zettelkasten_ember.png",
      "iconPath": "/assets/packs/v0.4-iron-guild/icons/tome_zettelkasten_ember.png",
      "lore": "Pages glow brighter with every atomic note linked inside Obsidian."
    }
  ]
}
```

Keeping item lore, unlock rules, and gold costs in `manifest.json` makes adding new seasonal gear as easy as running a sync/seed command during deployment.

---

## ComfyUI Pixel-Art Technical Spec & Cleanup Pipeline

Raw image-generation outputs often look blurry or contain inconsistent pixel sizes ("mixels") unless locked down with a repeatable ComfyUI + post-processing workflow:

1. **Resolution & Scaling Rule:** Generate at higher working resolution (for example `512×512` or `1024×1024` matching your pixel LoRA), then **nearest-neighbor downscale** strictly to an exact pixel grid (`64×64` or `128×128` for character layers, `32×32` for item icons). In CSS, always render sprites with `image-rendering: pixelated` at integer multipliers (`2×`, `3×`, `4×`).
2. **Consistent Pose & Lighting Anchor:** Fix one neutral front-facing or three-quarter RPG idle template image as a **ControlNet (Depth/OpenPose/Lineart)** reference for every armor generation, keeping consistent top-left warm lighting and dark `#1a1715` / `#221d1a` outlines across sets.
3. **Layered Isolation (for Option A/B):** Use binary **Inpaint Masks** bound tightly to one slot region (helm, torso, legs, weapon) over the locked base mannequin, then subtract the base silhouette mask so hidden skin/body parts don't bleed into armor layers.
4. **Palette Quantization & Transparency Cleanup:** Run a local Python/Pillow or Aseprite CLI pass to snap colors to a unified 32–64 color RPG palette (warm charcoal, parchment, burnished gold, crimson, steel, forest green), key out solid `#00FF00` or alpha matting halos cleanly, and strip stray semi-transparent pixels (`alpha < 128 → 0`, `alpha ≥ 128 → 255`).
5. **Web Size Budget:** Target **under 30 KB** per sprite/icon PNG and **under 350 KB** per camp background PNG using indexed PNG compression (`optipng` or Pillow `quantize`).

---

## Per-Release Art Drop Checklist

Before committing a new ComfyUI cosmetic pack to GitHub and deploying to Cloudflare:

- [ ] **Verify dimensions & crisp edges:** Every layer PNG matches exact `canvas.width × canvas.height` (`128×128` or `64×64`) with hard pixel edges (no anti-aliased halo).
- [ ] **Check visual stacking:** Test equipping new helm + chest + cloak + weapon combinations over `base_body` in a local preview page.
- [ ] **Validate `manifest.json`:** Ensure unique `id` values, valid `slot` names, valid relative `/assets/packs/...` paths, zero stat buffs, and balanced Gold / achievement unlock rules.
- [ ] **Push to `main`:** Cloudflare Workers Builds automatically publishes the new static pack and updates CDN caches globally within ~60 seconds.
