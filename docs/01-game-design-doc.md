# 01 — Game Design & RPG Mechanics

Status: Draft • Scope: v0.1–v1.0 • Audience: 2-Player Party → Open-Source BYOK • Host: Cloudflare Workers

**Design Anchor:** Every point of character power comes directly from real-world habits, training, study, and projects. Cosmetics are pure visual flex, missed commitments hit real HP, and weekly co-op or PvP battles revolve around shared stat challenges.

---

## Vision & Core Principles

Game Task Tracker turns daily knowledge work, training, and nutrition into a transparent RPG without forcing you and your friend to abandon the tools you already love. Instead of duplicating to-do lists inside yet another app, your existing Notion boards, Obsidian Zettelkasten vault, workout logs, and calorie trackers feed one unified character sheet and shared challenge arena.

Four core rules govern every mechanic in the game:

- **Goal:** **Pure Cosmetics Fairness** — armor, helmets, cloaks, weapons, and camp themes carry zero XP multipliers or stat boosts so neither player can "buy" a stronger build over the other.
- **Goal:** **Hardcore Daily Accountability** — missing committed daily quests deals genuine HP damage during the daily sync, giving real weight to consistency without ever deleting earned levels or unlocked cosmetics.
- **Goal:** **Domain-Aligned Progression** — Notion serves as the actionable quest board, while Obsidian acts as every class's Zettelkasten Skill Book for long-term mastery.
- **Non-Goal:** **Replacing Source Apps** — the tracker never tries to become a full note editor, workout logger, or calorie database; it reads, evaluates, and gamifies what you already record.

These principles keep the game focused on long-term real-world consistency rather than clicking buttons for cheap dopamine.

---

## The Six Core Stats

Every real-life action maps to one primary stat (and occasionally a secondary stat) from a classic six-stat RPG sheet. Rather than resetting each week, your cumulative stat ratings determine your class flavor, unlock cosmetic milestones, and power your output inside weekly stat-driven challenges.

| Stat | Domain | Primary Real-Life Sources | What It Represents |
| :--- | :--- | :--- | :--- |
| **STR** (Strength) | Heavy resistance training | Hevy workouts, lifting volume, compound PRs, strength CSV | Raw physical output and progressive overload |
| **END** (Endurance) | Conditioning & movement | Strava runs/cycling, cardio workouts, step/active minute targets | Work capacity, stamina, and aerobic grit |
| **VIT** (Vitality) | Fuel & recovery | Nutrition target adherence, protein goals, hydration, sleep metrics | Physical durability, HP regeneration, and recovery |
| **INT** (Intelligence) | Execution & deep technical work | CS projects, Notion technical quests, Google Docs deliverables, technical Obsidian notes | Problem solving, shipping artifacts, and applied skill |
| **WIS** (Wisdom) | Synthesis & reflection | Obsidian Zettelkasten permanent notes, `[[wikilinks]]`, MOCs, journaling | Connected knowledge, clarity, and long-term mastery |
| **DIS** (Discipline) | Consistency & execution | Daily completion rate, consecutive streak length, zero-miss survival | Mental toughness and keeping promises under friction |

Because you and your friend may use different fitness trackers or study tools, all stats are normalized through the same activity scoring pipeline before hitting your character sheets. As a result, a heavy leg session in Hevy and a structured CS sprint in Notion advance different stat lanes cleanly without distorting head-to-head fairness.

---

## Obsidian Zettelkasten Skill Book (The Grimoire)

While **Notion** tracks *what you need to do* (quests, deadlines, habits, and project tasks), **Obsidian** (synced via Google Drive) acts as your **Skill Book / Grimoire**. Regardless of whether a player leans toward a Strength, Scholar, or Hybrid playstyle, the Zettelkasten method rewards turning raw fleeting thoughts into durable, interconnected knowledge.

1. **Fleeting / Daily Captures** (`type: fleeting`): Quick study logs, workout observations, or raw session notes grant modest base XP and zero Skill Book mastery.
2. **Literature / Reference Notes** (`type: literature`): Summarizing a book chapter, lecture, paper, or training guide in your own words earns small `INT` or `WIS` points and marks a source ready for synthesis.
3. **Permanent Atomic Notes** (`type: permanent` or `#permanent`): Distilling one self-contained idea linked to at least two existing notes via `[[wikilinks]]` unlocks full `WIS`/`INT` rewards and adds a **Page** to your domain Skill Book.
4. **Maps of Content / Index Chapters** (`type: moc`): Curating a cluster of 5+ linked permanent notes around a topic (such as *Distributed Systems*, *Hypertrophy Programming*, or *Cloudflare Architecture*) completes a **Grimoire Chapter**, granting a Skill Book Rank-Up, bonus Gold, and achievement cosmetic unlocks.

To prevent spam or empty-file farming, the Obsidian connector checks minimum word counts, structural originality, and real `[[wikilink]]` graph growth since the previous sync. Over time, each player builds an actual searchable personal library whose visible RPG mastery mirrors genuine depth of understanding.

---

## Hardcore HP & Penalty System

Because you chose a **Hardcore RPG** loop, daily accountability needs real stakes while remaining fair around planned rest days and genuine illness. Every adventurer starts with **100 / 100 HP**, updated once per day during the `06:00 UTC` auto-sync (evaluating the previous completed calendar day in each player's configured timezone).

**HP Damage & Recovery Rules:**

- **Missed Notion Daily Quest:** −15 HP per missed daily commitment (capped at −45 HP per day so one chaotic day does not instant-kill a full-HP character).
- **Zero-Activity Ghost Day (when not marked Rest/Vacation):** −10 HP if zero quests, training sessions, nutrition logs, or Skill Book notes were recorded on an active day.
- **Recovery via VIT Quests:** Hitting daily calorie/protein targets restores +10 HP (up to 100 Max HP); logging a solid training session restores +5 HP.
- **Emergency Healing Potion:** Players may spend **100 Gold** inside the web app to restore +30 HP (limited to once every 48 hours so Gold cannot trivialize streaks).
- **Planned Rest & Deload Grace:** Marking a day in Notion or app settings as a scheduled Rest Day or Sick Day freezes daily HP penalties (capped at 2 planned rest days per week) while pausing streak increments rather than breaking them.

If an adventurer's HP drops to **0 HP ("Fallen" status)**, they trigger a **Fallen Penalty** rather than losing permanent levels or unlocked armor:

1. **Gold Loss:** 30% of unspent Gold in their pouch is forfeited immediately.
2. **Weekly Challenge Setback:** In **Co-op** challenges, the Fallen player's setback deducts 10% from the shared challenge meter; in **1v1 PvP**, the opponent gains a +15% lead bonus toward the weekly target.
3. **Revive State:** After resolving the penalty, the player revives at **50 HP** on the next day with a clean slate (and a temporary *Scarred* log entry in the party feed).

**Design Rule:** Owned cosmetics, cumulative stat points, and character level are **never** deleted when falling to 0 HP—only unspent Gold, streaks, and active Weekly Challenge momentum take the hit.

---

## Stat-Driven Weekly Challenges (Co-op & 1v1 PvP)

Instead of generic monster HP bars every single week, weekly goals are **Stat-Driven Challenges** built around concrete real-life outputs—like a CS project sprint, a physical volume milestone, or a Zettelkasten synthesis push. At the start of each week (Sunday evening or Monday `06:00 UTC`), the two-player party picks **one primary Weekly Challenge** in either **Co-op** or **1v1 PvP** mode, optionally staking Gold on PvP duels.

| Challenge Archetype | Target Stats | Mode | Example Real-Life Goal & Scoring | Reward on Victory |
| :--- | :--- | :--- | :--- | :--- |
| **Arcane CS Sprint** | `INT` + `DIS` | Co-op or PvP | Complete 12 Notion project milestones, 4 technical Docs/commits, and 3 technical Obsidian permanent notes | +250 Gold, +300 Bonus XP, Scholar Crest unlock |
| **Iron Volume Trial** | `STR` + `END` | Co-op or PvP | Log 4 strength workouts (or 25,000 kg total Hevy volume) + 90 cardio/conditioning minutes | +250 Gold, +300 Bonus XP, Vanguard Emblem unlock |
| **Metabolic Siege** | `VIT` + `DIS` | Co-op | Both players hit nutrition/protein targets on 6 of 7 days with zero 0-HP falls | +300 Gold each + 2x Healing Potion discount |
| **Grimoire Synthesis** | `WIS` + `INT` | PvP Duel | Race to promote 6 high-signal Zettelkasten permanent notes with 15+ valid `[[wikilinks]]` | Winner claims the Gold wager + Archivist Title |
| **Hexathlon Ironman** | All 6 Stats | Co-op | Combined party target requiring at least 100 challenge points across physical (`STR`/`END`/`VIT`) and mental (`INT`/`WIS`/`DIS`) lanes | Seasonal Boss Trophy + Rare Cosmetic Drop |

In **Co-op mode**, both players contribute toward a shared target threshold scaled to 2 players, encouraging communication and mutual accountability. In **1v1 PvP mode**, each player races against an identical stat-weighted point formula (for example, `1 Strength Set = 2 pts`, `1 Completed CS Milestone = 15 pts`, `1 Permanent Zettelkasten Note = 20 pts`), ensuring two people with different hobbies or schedules can still compete fairly inside the chosen challenge stat.

---

## Pure Cosmetics Economy & Progression Curve

Character levels track overall consistency across all six stats without gating any gameplay power. Each level `L` requires a gently rising XP threshold calculated by `XP_needed(L) = 250 + 100 × (L − 1) + 25 × (L − 1)²` (so Level 1 → 2 takes `250 XP`, Level 5 → 6 takes `1,050 XP`, and Level 10 → 11 takes `3,175 XP`).

**Gold & Cosmetic Sources:**

- **Daily Quests & Workouts:** Base Gold proportional to effort (typically 20–60 Gold per active day, plus a +25% bonus while on a 5+ day `DIS` streak).
- **Weekly Challenges:** Large Gold payouts (200–350 Gold) and exclusive challenge titles.
- **Milestone Achievements:** Special pixel-art cosmetics (weapons, cloaks, pets, camp backdrops) unlocked permanently by hitting stat milestones, completing Grimoire Chapters, or finishing seasonal challenges—never sold for real money and never granting hidden stat boosts.

Because every piece of gear is purely cosmetic, players can freely wear whatever armor set matches their mood or class fantasy while letting their real-life stat numbers and challenge record speak for themselves.
