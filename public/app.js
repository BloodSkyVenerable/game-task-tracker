const pingBtn = document.getElementById("ping-worker-btn");
const simulateBtn = document.getElementById("simulate-sync-btn");
const statusBadge = document.getElementById("worker-status-badge");
const coloEl = document.getElementById("telemetry-colo");
const cronEl = document.getElementById("telemetry-cron");
const timeEl = document.getElementById("telemetry-time");
const latencyEl = document.getElementById("telemetry-latency");
const dbEl = document.getElementById("telemetry-db");
const authEl = document.getElementById("telemetry-auth");
const authNavSlot = document.getElementById("auth-nav-slot");
const accountBanner = document.getElementById("account-banner");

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

const AUTH_ERROR_MESSAGES = {
  not_configured:
    "Google OAuth secrets are not configured yet on this Worker. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Cloudflare Secrets to enable sign-in.",
  access_denied:
    "Google sign-in was cancelled before granting permission.",
  invalid_state:
    "Sign-in session check expired or mismatched. Please click Sign in with Google again.",
  token_exchange_failed:
    "Google token exchange failed. Double-check your GOOGLE_CLIENT_SECRET and authorized redirect URI in Google Cloud Console.",
  userinfo_failed:
    "Signed in with Google, but failed to read your OpenID profile details. Please try again.",
};

let sampleCursor = 0;
let activeAuthError = null;

function formatUtcClock(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toISOString().replace("T", " ").slice(0, 19) + "Z";
}

function showAuthErrorBanner(errorCode) {
  if (!accountBanner) return;
  const msg =
    AUTH_ERROR_MESSAGES[errorCode] ??
    `Authentication returned an error (${errorCode}). Please try again.`;

  accountBanner.classList.remove("is-signed-in");
  accountBanner.classList.add("is-warning");
  accountBanner.replaceChildren();

  const row = document.createElement("div");
  row.className = "account-banner-row";

  const copyWrap = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = "Google Sign-In Notice";
  const body = document.createElement("p");
  body.className = "account-meta";
  body.textContent = msg;
  copyWrap.append(title, body);

  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "pixel-btn pixel-btn-sm pixel-btn-ghost";
  dismissBtn.textContent = "Dismiss";
  dismissBtn.addEventListener("click", () => {
    activeAuthError = null;
    accountBanner.hidden = true;
    accountBanner.replaceChildren();
    accountBanner.classList.remove("is-warning");
  });

  row.append(copyWrap, dismissBtn);
  accountBanner.append(row);
  accountBanner.hidden = false;
}

function checkAuthErrorFromUrl() {
  const url = new URL(window.location.href);
  const errorCode = url.searchParams.get("auth_error");
  if (!errorCode) {
    return;
  }

  activeAuthError = errorCode;
  url.searchParams.delete("auth_error");
  const cleanSearch = url.searchParams.toString();
  const cleanUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ""}${url.hash}`;
  window.history.replaceState({}, "", cleanUrl);

  showAuthErrorBanner(errorCode);
}

function renderSignedInBanner(user) {
  if (!accountBanner) return;
  accountBanner.classList.remove("is-warning");
  accountBanner.classList.add("is-signed-in");
  accountBanner.replaceChildren();

  const row = document.createElement("div");
  row.className = "account-banner-row";

  const identityWrap = document.createElement("div");
  identityWrap.className = "auth-user-pill";

  if (typeof user.avatarUrl === "string" && user.avatarUrl.startsWith("https://")) {
    const img = document.createElement("img");
    img.src = user.avatarUrl;
    img.alt = "";
    img.className = "auth-avatar";
    img.referrerPolicy = "no-referrer";
    identityWrap.append(img);
  }

  const textWrap = document.createElement("div");
  const titleEl = document.createElement("strong");
  titleEl.textContent = `${user.displayName} (${user.classTitle})`;

  const metaEl = document.createElement("div");
  metaEl.className = "account-meta";
  const driveStatus = user.driveConnected
    ? "Google Drive OAuth: Connected"
    : "Google Drive OAuth: Encryption key pending";
  const partyStatus = user.partyId
    ? `Party: ${user.partyId}`
    : "Party creation & invite codes ship next in Step 4 (v0.1.4)";
  metaEl.textContent = `${user.email} · ${driveStatus} · ${partyStatus}`;

  textWrap.append(titleEl, metaEl);
  identityWrap.append(textWrap);

  const statsStrip = document.createElement("div");
  statsStrip.className = "account-stats-strip";

  const badges = [
    `LVL ${user.level}`,
    `${user.xp} XP`,
    `${user.gold} Gold`,
    `HP ${user.hp}/${user.maxHp}`,
  ];
  for (const label of badges) {
    const chip = document.createElement("span");
    chip.className = "account-stat-chip";
    chip.textContent = label;
    statsStrip.append(chip);
  }

  row.append(identityWrap, statsStrip);
  accountBanner.append(row);
  accountBanner.hidden = false;
}

async function handleSignOut(button) {
  button.disabled = true;
  button.textContent = "Signing out...";
  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
  } finally {
    activeAuthError = null;
    await loadAuthState();
  }
}

async function loadAuthState() {
  if (!authNavSlot) return;

  try {
    const response = await fetch("/api/auth/me", {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    authNavSlot.replaceChildren();

    if (data.authenticated && data.user) {
      const pill = document.createElement("div");
      pill.className = "auth-user-pill";

      if (
        typeof data.user.avatarUrl === "string" &&
        data.user.avatarUrl.startsWith("https://")
      ) {
        const avatar = document.createElement("img");
        avatar.src = data.user.avatarUrl;
        avatar.alt = "";
        avatar.className = "auth-avatar";
        avatar.referrerPolicy = "no-referrer";
        pill.append(avatar);
      }

      const nameSpan = document.createElement("span");
      nameSpan.className = "auth-user-name";
      nameSpan.textContent = `${data.user.displayName} · LVL ${data.user.level}`;
      pill.append(nameSpan);

      const signOutBtn = document.createElement("button");
      signOutBtn.type = "button";
      signOutBtn.className = "pixel-btn pixel-btn-sm pixel-btn-ghost";
      signOutBtn.textContent = "Sign Out";
      signOutBtn.addEventListener("click", () => handleSignOut(signOutBtn));

      authNavSlot.append(pill, signOutBtn);
      renderSignedInBanner(data.user);
      return;
    }

    if (!activeAuthError && accountBanner) {
      accountBanner.hidden = true;
      accountBanner.replaceChildren();
      accountBanner.classList.remove("is-signed-in", "is-warning");
    }

    if (data.googleConfigured) {
      const signInLink = document.createElement("a");
      signInLink.href = "/api/auth/google";
      signInLink.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
      signInLink.textContent = "Sign in with Google";
      authNavSlot.append(signInLink);
    } else {
      const pendingTag = document.createElement("span");
      pendingTag.className = "auth-pending-tag";
      pendingTag.textContent = "Google Auth: Setup Pending";
      authNavSlot.append(pendingTag);
    }
  } catch {
    authNavSlot.replaceChildren();
    const errTag = document.createElement("span");
    errTag.className = "auth-pending-tag";
    errTag.textContent = "Auth Unavailable";
    authNavSlot.append(errTag);
  }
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
    statusBadge.textContent = `ONLINE (v${data.version ?? "0.1.3"})`;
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
    if (authEl) {
      const auth = data.auth;
      if (!auth || !auth.googleConfigured) {
        authEl.textContent = "Waiting for secrets";
      } else if (auth.encryptionConfigured) {
        authEl.textContent = "Ready (AES-GCM active)";
      } else {
        authEl.textContent = "Ready (encryption key pending)";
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

checkAuthErrorFromUrl();
loadAuthState();
pingWorkerStatus();
