const pingBtn = document.getElementById("ping-worker-btn");
const simulateBtn = document.getElementById("simulate-sync-btn");
const statusBadge = document.getElementById("worker-status-badge");
const coloEl = document.getElementById("telemetry-colo");
const cronEl = document.getElementById("telemetry-cron");
const timeEl = document.getElementById("telemetry-time");
const latencyEl = document.getElementById("telemetry-latency");
const dbEl = document.getElementById("telemetry-db");

const bossHpLabel = document.getElementById("boss-hp-label");
const bossHpFill = document.getElementById("boss-hp-fill");
const bossHpBarWrap = document.getElementById("boss-hp-bar-wrap");
const syncFeedList = document.getElementById("sync-feed-list");

const playerState = {
  a: {
    name: "Adventurer A",
    level: 7,
    xp: 420,
    xpMax: 600,
    card: document.getElementById("player-a-card"),
    levelEl: document.getElementById("player-a-level"),
    xpTextEl: document.getElementById("player-a-xp-text"),
    xpFillEl: document.getElementById("player-a-xp-fill"),
  },
  b: {
    name: "Adventurer B",
    level: 7,
    xp: 485,
    xpMax: 600,
    card: document.getElementById("player-b-card"),
    levelEl: document.getElementById("player-b-level"),
    xpTextEl: document.getElementById("player-b-xp-text"),
    xpFillEl: document.getElementById("player-b-xp-fill"),
  },
};

const bossState = {
  hp: 1240,
  maxHp: 2000,
};

const sampleEvents = [
  {
    player: "a",
    tag: "[OBSIDIAN]",
    detail: "Completed 3 daily note quests evaluated by Gemini Judge",
    xp: 90,
    dmg: 120,
  },
  {
    player: "b",
    tag: "[KCAL]",
    detail: "Logged balanced macros via Health Bridge",
    xp: 75,
    dmg: 95,
  },
  {
    player: "a",
    tag: "[HEVY]",
    detail: "Logged squat PR (+10 lb) & 12 working sets",
    xp: 125,
    dmg: 165,
  },
  {
    player: "b",
    tag: "[DOCS]",
    detail: "Updated Google Sheet milestone tracker & study log",
    xp: 85,
    dmg: 110,
  },
];

let sampleCursor = 0;

function formatUtcClock(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toISOString().replace("T", " ").slice(0, 19) + "Z";
}

async function pingWorkerStatus() {
  if (!pingBtn || !statusBadge) return;

  pingBtn.disabled = true;
  statusBadge.textContent = "Pinging...";
  statusBadge.classList.remove("is-online", "is-error");

  const start = performance.now();
  try {
    const response = await fetch("/api/status", {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    const elapsedMs = Math.max(1, Math.round(performance.now() - start));

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    statusBadge.textContent = `ONLINE (v${data.version ?? "0.1.2"})`;
    statusBadge.classList.add("is-online");

    if (coloEl) {
      const colo = data.edge?.colo ?? "local-dev";
      const country = data.edge?.country ?? "LOCAL";
      coloEl.textContent = `${colo} (${country})`;
    }
    if (cronEl) {
      cronEl.textContent = `${data.dailySync?.cron ?? "0 6 * * *"} (${data.dailySync?.timezone ?? "UTC"})`;
    }
    if (timeEl) {
      timeEl.textContent = formatUtcClock(data.serverTimeUtc);
    }
    if (latencyEl) {
      latencyEl.textContent = `${elapsedMs} ms`;
    }
    if (dbEl) {
      const db = data.database;
      if (!db || !db.bound) {
        dbEl.textContent = "Not bound yet";
      } else if (db.error) {
        dbEl.textContent = `Error: ${db.error}`;
      } else if (db.migrated) {
        dbEl.textContent = `Connected (${db.tablesCount}/${db.expectedTables} tables)`;
      } else {
        dbEl.textContent = `Bound (${db.tablesCount}/${db.expectedTables} tables)`;
      }
    }
  } catch (err) {
    statusBadge.textContent = "OFFLINE / LOCAL PREVIEW";
    statusBadge.classList.add("is-error");
    if (latencyEl) {
      latencyEl.textContent = err instanceof Error ? err.message : "Request failed";
    }
  } finally {
    pingBtn.disabled = false;
  }
}

function renderPlayer(p) {
  const pct = Math.min(100, Math.round((p.xp / p.xpMax) * 100));
  if (p.levelEl) p.levelEl.textContent = `LVL ${p.level}`;
  if (p.xpTextEl) p.xpTextEl.textContent = `${p.xp} / ${p.xpMax} XP`;
  if (p.xpFillEl) p.xpFillEl.style.width = `${pct}%`;
  if (p.card) {
    p.card.classList.add("is-pulsing");
    window.setTimeout(() => p.card.classList.remove("is-pulsing"), 240);
  }
}

function renderBoss() {
  const pct = Math.max(0, Math.min(100, Math.round((bossState.hp / bossState.maxHp) * 100)));
  if (bossHpLabel) {
    bossHpLabel.textContent = `${bossState.hp.toLocaleString()} / ${bossState.maxHp.toLocaleString()} HP`;
  }
  if (bossHpFill) {
    bossHpFill.style.width = `${pct}%`;
  }
  if (bossHpBarWrap) {
    bossHpBarWrap.setAttribute("aria-valuenow", String(bossState.hp));
  }
}

function runPreviewSync() {
  const event = sampleEvents[sampleCursor % sampleEvents.length];
  sampleCursor += 1;

  const target = playerState[event.player];
  let leveledUp = false;
  target.xp += event.xp;
  if (target.xp >= target.xpMax) {
    target.xp -= target.xpMax;
    target.level += 1;
    target.xpMax += 100;
    leveledUp = true;
  }
  renderPlayer(target);

  let bossReset = false;
  bossState.hp -= event.dmg;
  if (bossState.hp <= 0) {
    bossState.hp = bossState.maxHp;
    bossReset = true;
  }
  renderBoss();

  if (syncFeedList) {
    const li = document.createElement("li");
    li.className = "sync-feed-item";

    const msgSpan = document.createElement("span");
    const tagSpan = document.createElement("span");
    tagSpan.className = "sync-feed-tag";
    tagSpan.textContent = event.tag;

    let suffix = ` (+${event.xp} XP, -${event.dmg} Boss HP)`;
    if (leveledUp) suffix += ` — ${target.name} leveled up to LVL ${target.level}!`;
    if (bossReset) suffix += " — Boss defeated! Fresh raid spawned.";

    msgSpan.append(tagSpan, ` ${target.name}: ${event.detail}${suffix}`);

    const timeSpan = document.createElement("span");
    timeSpan.textContent = "Preview";

    li.append(msgSpan, timeSpan);
    syncFeedList.prepend(li);

    while (syncFeedList.children.length > 5) {
      syncFeedList.lastElementChild?.remove();
    }
  }
}

if (pingBtn) {
  pingBtn.addEventListener("click", pingWorkerStatus);
}

if (simulateBtn) {
  simulateBtn.addEventListener("click", runPreviewSync);
}

pingWorkerStatus();
