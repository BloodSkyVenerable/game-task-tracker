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

const partyHeadingEl = document.getElementById("party-heading");
const partySectionNoteEl = document.getElementById("party-section-note");
const partyLiveRoot = document.getElementById("party-live-root");
const partyDemoRoot = document.getElementById("party-demo-root");

const navVaultLink = document.getElementById("nav-vault-link");
const byokVaultSection = document.getElementById("byok-vault");
const vaultGrid = document.getElementById("vault-grid");

const bossHpLabel = document.getElementById("boss-hp-label");
const bossHpFill = document.getElementById("boss-hp-fill");
const bossHpBarWrap = document.getElementById("boss-hp-bar-wrap");
const syncFeedList = document.getElementById("sync-feed-list");

const PENDING_INVITE_KEY = "gtt_pending_invite";

const CORE_STAT_OPTIONS = [
  ["STR", "STR — Strength (Lifting)"],
  ["END", "END — Endurance (Cardio)"],
  ["VIT", "VIT — Vitality (Fuel / Sleep)"],
  ["INT", "INT — Intelligence (CS / Docs)"],
  ["WIS", "WIS — Wisdom (Obsidian / Study)"],
  ["DIS", "DIS — Discipline (Consistency)"],
];

const QUEST_DIFFICULTY_META = {
  trivial: { label: "Trivial (+20 XP · +8g · +5 Challenge pts)", xp: 20, gold: 8, primary: 1, secondary: 0, challenge: 5 },
  easy: { label: "Easy (+45 XP · +15g · +10 Challenge pts)", xp: 45, gold: 15, primary: 1, secondary: 0, challenge: 10 },
  medium: { label: "Medium (+85 XP · +25g · +20 Challenge pts)", xp: 85, gold: 25, primary: 2, secondary: 1, challenge: 20 },
  hard: { label: "Hard (+140 XP · +40g · +35 Challenge pts)", xp: 140, gold: 40, primary: 3, secondary: 1, challenge: 35 },
  epic: { label: "Epic (+220 XP · +65g · +55 Challenge pts)", xp: 220, gold: 65, primary: 5, secondary: 2, challenge: 55 },
};

const HP_REASON_LABELS = {
  missed_daily: "MISSED",
  ghost_day: "GHOST DAY",
  rest_grace: "REST GRACE",
  potion: "POTION",
  vit_recovery: "VIT HEAL",
  training_recovery: "TRAIN HEAL",
  fallen_penalty: "0-HP FALLEN",
};

const AI_PRESET_DEFAULTS = {
  google_ai_studio: { label: "Google AI Studio (Gemini)", model: "gemini-3.5-flash-lite", baseUrl: "" },
  openai: { label: "OpenAI", model: "gpt-4o-mini", baseUrl: "" },
  anthropic: { label: "Anthropic (Claude)", model: "claude-3-5-haiku-latest", baseUrl: "" },
  openrouter: { label: "OpenRouter", model: "google/gemini-2.5-flash", baseUrl: "https://openrouter.ai/api/v1" },
  groq: { label: "Groq", model: "llama-3.3-70b-versatile", baseUrl: "https://api.groq.com/openai/v1" },
  ollama: { label: "Ollama / Self-Hosted Tunnel", model: "llama3.2", baseUrl: "https://ollama.example.com/v1" },
};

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
let profileEditorOpen = false;
let currentSignedInUser = null;
let liveQuestNotice = "";
let liveQuestNoticeIsError = false;
let liveHpNotice = "";
let liveHpNoticeIsError = false;
let liveChallengeNotice = "";
let liveChallengeNoticeIsError = false;
let liveSyncNotice = "";
let liveSyncNoticeIsError = false;
let liveAiChronicle = null;

async function triggerNotionSync(buttonEl, defaultLabel, setInlineFeedback) {
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = "Syncing Notion...";
  }
  if (setInlineFeedback) {
    setInlineFeedback("", false);
  }

  try {
    const res = await fetch("/api/sync/notion", {
      method: "POST",
      headers: { Accept: "application/json" },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const msg = data.error || `Notion sync failed (HTTP ${res.status}).`;
      liveSyncNotice = msg;
      liveSyncNoticeIsError = true;
      if (setInlineFeedback) setInlineFeedback(msg, true);
      if (currentSignedInUser) {
        await Promise.all([
          loadPartyState(currentSignedInUser),
          loadVaultState(currentSignedInUser),
        ]);
      }
      return;
    }

    const s = data.summary || {};
    const parts = [];
    if (s.newQuestsIngested > 0) {
      parts.push(`Synced ${s.newQuestsIngested} Notion quest(s)`);
      parts.push(`+${s.totalXpAwarded} XP`);
      parts.push(`+${s.totalGoldAwarded} Gold`);
      if (s.totalChallengePoints > 0) {
        parts.push(`+${s.totalChallengePoints} Challenge pts`);
      }
      if (s.totalHpRecovered > 0) {
        parts.push(`+${s.totalHpRecovered} HP healed`);
      }
      if (s.questsCappedCount > 0) {
        parts.push(`daily 300 XP cap hit on ${s.questsCappedCount}`);
      }
    } else {
      parts.push(
        `Notion up to date (${s.skippedAlreadySynced ?? 0} already synced · ${s.openQuestsCount ?? 0} open)`,
      );
    }

    if (s.hpDamageDealt > 0) {
      parts.push(
        `Overdue yesterday daily: -${s.hpDamageDealt} HP${s.hpPenaltyFallen ? " (0 HP FALLEN!)" : ""}`,
      );
    } else if (s.restGraceRecorded) {
      parts.push("Planned Rest applied for yesterday (0 HP)");
    }

    if (s.dataSourceAutoDiscovered) {
      parts.push("Data Source ID auto-discovered");
    }

    const msg = parts.join(" · ");
    liveSyncNotice = msg;
    liveSyncNoticeIsError = Boolean(s.hpPenaltyFallen);
    if (setInlineFeedback) setInlineFeedback(msg, Boolean(s.hpPenaltyFallen));

    await refreshLiveGameplay();
    if (currentSignedInUser) {
      await loadVaultState(currentSignedInUser, msg);
    }
  } catch {
    const errMsg = "Network error while syncing Notion Quest Board.";
    liveSyncNotice = errMsg;
    liveSyncNoticeIsError = true;
    if (setInlineFeedback) setInlineFeedback(errMsg, true);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = defaultLabel;
    }
  }
}

async function triggerObsidianSync(buttonEl, defaultLabel, setInlineFeedback) {
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = "Syncing Obsidian...";
  }
  if (setInlineFeedback) {
    setInlineFeedback("", false);
  }

  try {
    const res = await fetch("/api/sync/obsidian", {
      method: "POST",
      headers: { Accept: "application/json" },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const msg = data.error || `Obsidian sync failed (HTTP ${res.status}).`;
      liveSyncNotice = msg;
      liveSyncNoticeIsError = true;
      if (setInlineFeedback) setInlineFeedback(msg, true);
      if (currentSignedInUser) {
        await Promise.all([
          loadPartyState(currentSignedInUser),
          loadVaultState(currentSignedInUser),
        ]);
      }
      return;
    }

    const s = data.summary || {};
    const parts = [];
    if (s.activitiesCreated > 0) {
      parts.push(
        `Synced ${s.notesIndexed} note(s) (${s.activitiesCreated} new activity)`,
      );
      parts.push(`+${s.totalXpAwarded} XP`);
      parts.push(`+${s.totalGoldAwarded} Gold`);
      if (s.totalChallengePoints > 0) {
        parts.push(`+${s.totalChallengePoints} Challenge pts`);
      }
      if (s.promotedPermanentCount > 0) {
        parts.push(`${s.promotedPermanentCount} Permanent page(s)`);
      }
      if (s.mocCompletedCount > 0) {
        parts.push(`${s.mocCompletedCount} MOC chapter(s)`);
      }
      if (s.cappedCount > 0) {
        parts.push(`daily 250 XP cap hit on ${s.cappedCount}`);
      }
    } else if (s.notesIndexed > 0) {
      parts.push(
        `Indexed ${s.notesIndexed} updated Obsidian note(s) (write 50+ words / 2+ wikilinks for mastery)`,
      );
    } else {
      parts.push(
        `Obsidian Grimoire up to date (${s.scannedFiles ?? 0} markdown files scanned, ${s.unchangedSkipped ?? 0} unchanged)`,
      );
    }

    if (s.deferredCount > 0) {
      parts.push(`${s.deferredCount} more queued — click Sync again to continue`);
    }

    const msg = parts.join(" · ");
    liveSyncNotice = msg;
    liveSyncNoticeIsError = false;
    if (setInlineFeedback) setInlineFeedback(msg, false);

    await refreshLiveGameplay();
    if (currentSignedInUser) {
      await loadVaultState(currentSignedInUser, msg);
    }
  } catch {
    const errMsg = "Network error while syncing Obsidian Drive vault.";
    liveSyncNotice = errMsg;
    liveSyncNoticeIsError = true;
    if (setInlineFeedback) setInlineFeedback(errMsg, true);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = defaultLabel;
    }
  }
}

async function triggerDriveDocsSync(buttonEl, defaultLabel, setInlineFeedback) {
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = "Syncing Docs/Sheets...";
  }
  if (setInlineFeedback) {
    setInlineFeedback("", false);
  }

  try {
    const res = await fetch("/api/sync/drive-docs", {
      method: "POST",
      headers: { Accept: "application/json" },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const msg =
        data.error || `Google Docs / Sheets sync failed (HTTP ${res.status}).`;
      liveSyncNotice = msg;
      liveSyncNoticeIsError = true;
      if (setInlineFeedback) setInlineFeedback(msg, true);
      if (currentSignedInUser) {
        await Promise.all([
          loadPartyState(currentSignedInUser),
          loadVaultState(currentSignedInUser),
        ]);
      }
      return;
    }

    const s = data.summary || {};
    const parts = [];
    if (s.activitiesCreated > 0) {
      parts.push(
        `Synced ${s.docsScanned ?? 0} doc(s) & ${s.sheetsScanned ?? 0} sheet(s) (${s.activitiesCreated} milestone(s))`,
      );
      parts.push(`+${s.totalXpAwarded} XP`);
      parts.push(`+${s.totalGoldAwarded} Gold`);
      if (s.totalChallengePoints > 0) {
        parts.push(`+${s.totalChallengePoints} Challenge pts`);
      }
      if (s.cappedCount > 0) {
        parts.push(`daily 250 XP cap hit on ${s.cappedCount}`);
      }
    } else if (s.exportedFiles > 0) {
      parts.push(
        `Scanned ${s.exportedFiles} updated deliverable(s) (write 150+ net words in Docs or check rows in Sheets for XP)`,
      );
    } else {
      parts.push(
        `Docs & Sheets up to date (${s.scannedFiles ?? 0} files scanned, ${s.unchangedSkipped ?? 0} unchanged)`,
      );
    }

    if (s.deferredCount > 0) {
      parts.push(`${s.deferredCount} more queued — click Sync again`);
    }

    const msg = parts.join(" · ");
    liveSyncNotice = msg;
    liveSyncNoticeIsError = false;
    if (setInlineFeedback) setInlineFeedback(msg, false);

    await refreshLiveGameplay();
    if (currentSignedInUser) {
      await loadVaultState(currentSignedInUser, msg);
    }
  } catch {
    const errMsg = "Network error while syncing Google Docs / Sheets.";
    liveSyncNotice = errMsg;
    liveSyncNoticeIsError = true;
    if (setInlineFeedback) setInlineFeedback(errMsg, true);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = defaultLabel;
    }
  }
}

async function triggerHevySync(buttonEl, defaultLabel, setInlineFeedback) {
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = "Syncing Hevy...";
  }
  if (setInlineFeedback) {
    setInlineFeedback("", false);
  }

  try {
    const res = await fetch("/api/sync/hevy", {
      method: "POST",
      headers: { Accept: "application/json" },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const msg = data.error || `Hevy sync failed (HTTP ${res.status}).`;
      liveSyncNotice = msg;
      liveSyncNoticeIsError = true;
      if (setInlineFeedback) setInlineFeedback(msg, true);
      if (currentSignedInUser) {
        await Promise.all([
          loadPartyState(currentSignedInUser),
          loadVaultState(currentSignedInUser),
        ]);
      }
      return;
    }

    const s = data.summary || {};
    const parts = [];
    if (s.workoutsIngested > 0) {
      parts.push(
        `Synced ${s.workoutsIngested} Hevy workout(s) (${s.totalSets ?? 0} sets)`,
      );
      parts.push(`+${s.totalXpAwarded} XP`);
      parts.push(`+${s.totalGoldAwarded} Gold`);
      if (s.totalHpRecovered > 0) {
        parts.push(`+${s.totalHpRecovered} HP`);
      }
      if (s.totalChallengePoints > 0) {
        parts.push(`+${s.totalChallengePoints} Challenge pts`);
      }
      if (s.cappedCount > 0) {
        parts.push(`daily 300 XP cap hit on ${s.cappedCount}`);
      }
    } else {
      parts.push(
        `Hevy up to date (${s.workoutsScanned ?? 0} workouts scanned, ${s.skippedAlreadySynced ?? 0} already synced)`,
      );
    }

    const msg = parts.join(" · ");
    liveSyncNotice = msg;
    liveSyncNoticeIsError = false;
    if (setInlineFeedback) setInlineFeedback(msg, false);

    await refreshLiveGameplay();
    if (currentSignedInUser) {
      await loadVaultState(currentSignedInUser, msg);
    }
  } catch {
    const errMsg = "Network error while syncing Hevy workouts.";
    liveSyncNotice = errMsg;
    liveSyncNoticeIsError = true;
    if (setInlineFeedback) setInlineFeedback(errMsg, true);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = defaultLabel;
    }
  }
}

async function triggerSyncAll(buttonEl, defaultLabel) {
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = "Syncing All...";
  }

  try {
    const res = await fetch("/api/sync/all", {
      method: "POST",
      headers: { Accept: "application/json" },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const msg = data.error || `Sync All failed (HTTP ${res.status}).`;
      liveSyncNotice = msg;
      liveSyncNoticeIsError = true;
      if (currentSignedInUser) {
        await Promise.all([
          loadPartyState(currentSignedInUser),
          loadVaultState(currentSignedInUser),
        ]);
      }
      return;
    }

    const c = data.connectors || {};
    const names = [];
    const errors = [];
    if (c.notion?.configured) {
      if (c.notion.ok) names.push("Notion");
      else if (c.notion.error) errors.push(`Notion: ${c.notion.error}`);
    }
    if (c.obsidian?.configured) {
      if (c.obsidian.ok) names.push("Obsidian");
      else if (c.obsidian.error) errors.push(`Obsidian: ${c.obsidian.error}`);
    }
    if (c.driveDocs?.configured) {
      if (c.driveDocs.ok) names.push("Docs/Sheets");
      else if (c.driveDocs.error)
        errors.push(`Docs/Sheets: ${c.driveDocs.error}`);
    }
    if (c.hevy?.configured) {
      if (c.hevy.ok) names.push("Hevy");
      else if (c.hevy.error) errors.push(`Hevy: ${c.hevy.error}`);
    }

    const parts = [
      `Synced ${names.join(", ") || "connectors"} (${data.totalEventsIngested ?? 0} event(s))`,
    ];
    if ((data.totalXpAwarded ?? 0) > 0) {
      parts.push(`+${data.totalXpAwarded} XP`);
    }
    if ((data.totalGoldAwarded ?? 0) > 0) {
      parts.push(`+${data.totalGoldAwarded} Gold`);
    }
    if (errors.length > 0) {
      parts.push(`Partial error: ${errors.join(" | ")}`);
    }

    const msg = parts.join(" · ");
    liveSyncNotice = msg;
    liveSyncNoticeIsError = errors.length > 0;

    await refreshLiveGameplay();
    if (currentSignedInUser) {
      await loadVaultState(currentSignedInUser, msg);
    }
  } catch {
    liveSyncNotice = "Network error while running Sync All.";
    liveSyncNoticeIsError = true;
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = defaultLabel;
    }
  }
}

function formatUtcClock(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toISOString().replace("T", " ").slice(0, 19) + "Z";
}

function captureInviteAndErrorsFromUrl() {
  const url = new URL(window.location.href);
  let urlMutated = false;

  const invite = url.searchParams.get("invite");
  if (invite && invite.trim()) {
    try {
      window.sessionStorage.setItem(
        PENDING_INVITE_KEY,
        invite.trim().toUpperCase(),
      );
    } catch {
      // Ignore storage quota / private mode restrictions
    }
    url.searchParams.delete("invite");
    urlMutated = true;
  }

  const errorCode = url.searchParams.get("auth_error");
  if (errorCode) {
    activeAuthError = errorCode;
    url.searchParams.delete("auth_error");
    urlMutated = true;
    showAuthErrorBanner(errorCode);
  }

  if (urlMutated) {
    const cleanSearch = url.searchParams.toString();
    const cleanUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ""}${url.hash}`;
    window.history.replaceState({}, "", cleanUrl);
  }
}

function getPendingInvite() {
  try {
    return window.sessionStorage.getItem(PENDING_INVITE_KEY) || "";
  } catch {
    return "";
  }
}

function clearPendingInvite() {
  try {
    window.sessionStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    // Ignore
  }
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
  const partyStatus = user.partyName
    ? `Party: ${user.partyName}`
    : user.partyId
      ? `Party: ${user.partyId}`
      : "No party yet — create or join below";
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

async function copyTextWithButtonFeedback(text, button, defaultLabel) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied!";
    window.setTimeout(() => {
      button.textContent = defaultLabel;
    }, 1500);
  } catch {
    window.prompt("Copy this value:", text);
  }
}

function buildProfileEditorPanel(currentUser) {
  const panel = document.createElement("section");
  panel.className = "profile-editor-panel";

  const heading = document.createElement("h3");
  heading.textContent = "Character Profile & Timezone";

  const form = document.createElement("form");
  const grid = document.createElement("div");
  grid.className = "profile-editor-grid";

  const nameGroup = document.createElement("div");
  nameGroup.className = "field-group";
  const nameLabel = document.createElement("label");
  nameLabel.className = "field-label";
  nameLabel.htmlFor = "profile-display-name";
  nameLabel.textContent = "Display Name";
  const nameInput = document.createElement("input");
  nameInput.id = "profile-display-name";
  nameInput.type = "text";
  nameInput.className = "pixel-input";
  nameInput.required = true;
  nameInput.maxLength = 40;
  nameInput.value = currentUser.displayName;
  nameGroup.append(nameLabel, nameInput);

  const classGroup = document.createElement("div");
  classGroup.className = "field-group";
  const classLabel = document.createElement("label");
  classLabel.className = "field-label";
  classLabel.htmlFor = "profile-class-title";
  classLabel.textContent = "Class Title";
  const classInput = document.createElement("input");
  classInput.id = "profile-class-title";
  classInput.type = "text";
  classInput.className = "pixel-input";
  classInput.required = true;
  classInput.maxLength = 32;
  classInput.placeholder = "Iron Vanguard / Rune Archivist";
  classInput.value = currentUser.classTitle;
  classGroup.append(classLabel, classInput);

  const tzGroup = document.createElement("div");
  tzGroup.className = "field-group";
  const tzLabel = document.createElement("label");
  tzLabel.className = "field-label";
  tzLabel.htmlFor = "profile-timezone";
  tzLabel.textContent = "Timezone (IANA)";
  const tzRow = document.createElement("div");
  tzRow.className = "field-row-inline";
  const tzInput = document.createElement("input");
  tzInput.id = "profile-timezone";
  tzInput.type = "text";
  tzInput.className = "pixel-input";
  tzInput.required = true;
  tzInput.maxLength = 64;
  tzInput.value = currentUser.timezone;
  const autoTzBtn = document.createElement("button");
  autoTzBtn.type = "button";
  autoTzBtn.className = "pixel-btn pixel-btn-sm pixel-btn-ghost";
  autoTzBtn.textContent = "Use Browser Timezone";
  autoTzBtn.addEventListener("click", () => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (detected) {
      tzInput.value = detected;
    }
  });
  tzRow.append(tzInput, autoTzBtn);
  tzGroup.append(tzLabel, tzRow);

  grid.append(nameGroup, classGroup, tzGroup);

  const actions = document.createElement("div");
  actions.className = "field-row-inline";

  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  saveBtn.textContent = "Save Profile";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "pixel-btn pixel-btn-ghost pixel-btn-sm";
  closeBtn.textContent = "Close";
  closeBtn.addEventListener("click", () => {
    profileEditorOpen = false;
    loadAuthState();
  });

  const feedback = document.createElement("p");
  feedback.className = "inline-feedback";

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    feedback.className = "inline-feedback";
    feedback.textContent = "";

    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          displayName: nameInput.value.trim(),
          classTitle: classInput.value.trim(),
          timezone: tzInput.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        feedback.classList.add("is-error");
        feedback.textContent = data.error || "Failed to update profile.";
        return;
      }

      profileEditorOpen = false;
      await loadAuthState();
    } catch {
      feedback.classList.add("is-error");
      feedback.textContent = "Network error while saving profile.";
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Profile";
    }
  });

  actions.append(saveBtn, closeBtn);
  form.append(grid, actions, feedback);
  panel.append(heading, form);
  return panel;
}

function buildSyncStatusBarIfPresent() {
  if (!liveSyncNotice) return null;
  const bar = document.createElement("div");
  bar.className = `sync-status-bar${liveSyncNoticeIsError ? " is-error" : ""}`;
  bar.setAttribute("role", "status");
  bar.textContent = liveSyncNotice;
  return bar;
}

function buildPartySetupView(currentUser) {
  const fragment = document.createDocumentFragment();

  const toggleRow = document.createElement("div");
  toggleRow.className = "party-header-bar";

  const introWrap = document.createElement("div");
  const introTitle = document.createElement("h3");
  introTitle.className = "party-header-title";
  introTitle.textContent = "Start Your Two-Player Adventure";
  const introMeta = document.createElement("div");
  introMeta.className = "party-header-meta";
  introMeta.textContent = `Signed in as ${currentUser.displayName} · ${currentUser.classTitle} · ${currentUser.timezone}`;
  introWrap.append(introTitle, introMeta);

  const actions = document.createElement("div");
  actions.className = "party-header-actions";

  const syncAllBtn = document.createElement("button");
  syncAllBtn.type = "button";
  syncAllBtn.className = "pixel-btn pixel-btn-primary pixel-btn-sm";
  syncAllBtn.textContent = "Sync All";
  syncAllBtn.addEventListener("click", () =>
    triggerSyncAll(syncAllBtn, "Sync All"),
  );

  const syncNotionBtn = document.createElement("button");
  syncNotionBtn.type = "button";
  syncNotionBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  syncNotionBtn.textContent = "Sync Notion";
  syncNotionBtn.addEventListener("click", () =>
    triggerNotionSync(syncNotionBtn, "Sync Notion"),
  );

  const syncObsidianBtn = document.createElement("button");
  syncObsidianBtn.type = "button";
  syncObsidianBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  syncObsidianBtn.textContent = "Sync Obsidian";
  syncObsidianBtn.addEventListener("click", () =>
    triggerObsidianSync(syncObsidianBtn, "Sync Obsidian"),
  );

  const editProfileBtn = document.createElement("button");
  editProfileBtn.type = "button";
  editProfileBtn.className = "pixel-btn pixel-btn-ghost pixel-btn-sm";
  editProfileBtn.textContent = profileEditorOpen
    ? "Hide Character Settings"
    : "Edit Character";
  editProfileBtn.addEventListener("click", () => {
    profileEditorOpen = !profileEditorOpen;
    loadPartyState(currentUser);
  });

  actions.append(syncAllBtn, syncNotionBtn, syncObsidianBtn, editProfileBtn);
  toggleRow.append(introWrap, actions);
  fragment.append(toggleRow);

  const syncBar = buildSyncStatusBarIfPresent();
  if (syncBar) fragment.append(syncBar);

  if (profileEditorOpen) {
    fragment.append(buildProfileEditorPanel(currentUser));
  }

  const setupGrid = document.createElement("div");
  setupGrid.className = "party-setup-grid";

  // Create Party Card
  const createCard = document.createElement("article");
  createCard.className = "party-form-card";
  const createHeading = document.createElement("h3");
  createHeading.textContent = "Create a New Party";
  const createHint = document.createElement("p");
  createHint.className = "party-form-hint";
  createHint.textContent =
    "Create your campfire ledger and get a short invite code to share with your friend.";

  const createForm = document.createElement("form");
  const createGroup = document.createElement("div");
  createGroup.className = "field-group";
  const createLabel = document.createElement("label");
  createLabel.className = "field-label";
  createLabel.htmlFor = "create-party-name";
  createLabel.textContent = "Party Name";
  const createInput = document.createElement("input");
  createInput.id = "create-party-name";
  createInput.type = "text";
  createInput.className = "pixel-input";
  createInput.required = true;
  createInput.minLength = 2;
  createInput.maxLength = 40;
  createInput.placeholder = "e.g. Campfire Vanguard";
  createGroup.append(createLabel, createInput);

  const createBtn = document.createElement("button");
  createBtn.type = "submit";
  createBtn.className = "pixel-btn pixel-btn-primary pixel-btn-sm";
  createBtn.textContent = "Create Party";

  const createFeedback = document.createElement("p");
  createFeedback.className = "inline-feedback";

  createForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    createBtn.disabled = true;
    createBtn.textContent = "Creating...";
    createFeedback.className = "inline-feedback";
    createFeedback.textContent = "";

    try {
      const res = await fetch("/api/party/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: createInput.value.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        createFeedback.classList.add("is-error");
        createFeedback.textContent = data.error || "Could not create party.";
        return;
      }

      clearPendingInvite();
      await loadAuthState();
    } catch {
      createFeedback.classList.add("is-error");
      createFeedback.textContent = "Network error while creating party.";
    } finally {
      createBtn.disabled = false;
      createBtn.textContent = "Create Party";
    }
  });

  createForm.append(createGroup, createBtn, createFeedback);
  createCard.append(createHeading, createHint, createForm);

  // Join Party Card
  const joinCard = document.createElement("article");
  joinCard.className = "party-form-card";
  const joinHeading = document.createElement("h3");
  joinHeading.textContent = "Join Friend's Party";
  const joinHint = document.createElement("p");
  joinHint.className = "party-form-hint";
  joinHint.textContent =
    "Already have an invite code from your friend? Paste it below to link your character sheets.";

  const joinForm = document.createElement("form");
  const joinGroup = document.createElement("div");
  joinGroup.className = "field-group";
  const joinLabel = document.createElement("label");
  joinLabel.className = "field-label";
  joinLabel.htmlFor = "join-invite-code";
  joinLabel.textContent = "Invite Code";
  const joinInput = document.createElement("input");
  joinInput.id = "join-invite-code";
  joinInput.type = "text";
  joinInput.className = "pixel-input";
  joinInput.required = true;
  joinInput.maxLength = 24;
  joinInput.placeholder = "e.g. IRON-7K4M";
  const pendingInvite = getPendingInvite();
  if (pendingInvite) {
    joinInput.value = pendingInvite;
  }
  joinGroup.append(joinLabel, joinInput);

  const joinBtn = document.createElement("button");
  joinBtn.type = "submit";
  joinBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  joinBtn.textContent = "Join Party";

  const joinFeedback = document.createElement("p");
  joinFeedback.className = "inline-feedback";

  joinForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    joinBtn.disabled = true;
    joinBtn.textContent = "Joining...";
    joinFeedback.className = "inline-feedback";
    joinFeedback.textContent = "";

    try {
      const res = await fetch("/api/party/join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ inviteCode: joinInput.value.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        joinFeedback.classList.add("is-error");
        joinFeedback.textContent = data.error || "Could not join party.";
        return;
      }

      clearPendingInvite();
      await loadAuthState();
    } catch {
      joinFeedback.classList.add("is-error");
      joinFeedback.textContent = "Network error while joining party.";
    } finally {
      joinBtn.disabled = false;
      joinBtn.textContent = "Join Party";
    }
  });

  joinForm.append(joinGroup, joinBtn, joinFeedback);
  joinCard.append(joinHeading, joinHint, joinForm);

  setupGrid.append(createCard, joinCard);
  fragment.append(setupGrid);
  return fragment;
}

async function triggerPotionDrink(setFeedbackFn, buttonEl) {
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = "Brewing...";
  }
  try {
    const res = await fetch("/api/hp/potion", {
      method: "POST",
      headers: { Accept: "application/json" },
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      const errMsg = data.error || "Could not drink Healing Potion.";
      if (setFeedbackFn) {
        setFeedbackFn(errMsg, true);
      } else {
        liveHpNotice = errMsg;
        liveHpNoticeIsError = true;
      }
      return;
    }

    liveHpNotice = `Drank Healing Potion: +${data.healed} HP (now ${data.hpAfter} HP, -100 Gold).`;
    liveHpNoticeIsError = false;
    await refreshLiveGameplay();
  } catch {
    if (setFeedbackFn) {
      setFeedbackFn("Network error while drinking potion.", true);
    } else {
      liveHpNotice = "Network error while drinking potion.";
      liveHpNoticeIsError = true;
    }
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = "Drink Potion (100g → +30 HP)";
    }
  }
}

function buildMemberCard(member, slotIndex, potionStatus) {
  const card = document.createElement("article");
  card.className = "adventurer-ledger";

  const header = document.createElement("div");
  header.className = "adventurer-header";

  const identity = document.createElement("div");
  identity.className = "adventurer-identity";

  if (
    typeof member.avatarUrl === "string" &&
    member.avatarUrl.startsWith("https://")
  ) {
    const img = document.createElement("img");
    img.src = member.avatarUrl;
    img.alt = "";
    img.className = "adventurer-avatar-img";
    img.referrerPolicy = "no-referrer";
    identity.append(img);
  } else {
    const badge = document.createElement("div");
    badge.className = `avatar-badge ${
      slotIndex % 2 === 0 ? "avatar-vanguard" : "avatar-archivist"
    }`;
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = `P${slotIndex + 1}`;
    identity.append(badge);
  }

  const nameBlock = document.createElement("div");
  const nameEl = document.createElement("h3");
  nameEl.className = "adventurer-name";
  const tags = [];
  if (member.isCurrentUser) tags.push("You");
  if (member.isLeader) tags.push("Leader");
  nameEl.textContent =
    tags.length > 0
      ? `${member.displayName} (${tags.join(" · ")})`
      : member.displayName;

  const classEl = document.createElement("div");
  classEl.className = "adventurer-class";
  classEl.textContent = `${member.classTitle} · ${member.timezone}`;

  nameBlock.append(nameEl, classEl);
  identity.append(nameBlock);

  const levelTag = document.createElement("span");
  levelTag.className = "level-tag";
  levelTag.textContent = `LVL ${member.level}`;

  header.append(identity, levelTag);

  // Vital Bars (Hardcore HP + XP)
  const vitalBars = document.createElement("div");
  vitalBars.className = "vital-bars";

  const hpPct =
    member.maxHp > 0
      ? Math.max(0, Math.min(100, Math.round((member.hp / member.maxHp) * 100)))
      : 0;
  const hpBlock = document.createElement("div");
  hpBlock.className = "xp-block";
  const hpLabels = document.createElement("div");
  hpLabels.className = "xp-labels";
  const hpTitle = document.createElement("span");
  hpTitle.textContent = "Hardcore HP";
  const hpText = document.createElement("span");
  hpText.textContent = `${member.hp} / ${member.maxHp} HP`;
  hpLabels.append(hpTitle, hpText);
  const hpTrack = document.createElement("div");
  hpTrack.className = "bar-track";
  const hpFill = document.createElement("div");
  hpFill.className = "bar-fill bar-fill-hp";
  hpFill.style.width = `${hpPct}%`;
  hpTrack.append(hpFill);
  hpBlock.append(hpLabels, hpTrack);

  const xpPct =
    member.xpForNextLevel > 0
      ? Math.max(
          0,
          Math.min(100, Math.round((member.xp / member.xpForNextLevel) * 100)),
        )
      : 0;
  const xpBlock = document.createElement("div");
  xpBlock.className = "xp-block";
  const xpLabels = document.createElement("div");
  xpLabels.className = "xp-labels";
  const xpTitle = document.createElement("span");
  xpTitle.textContent = "Experience";
  const xpText = document.createElement("span");
  xpText.textContent = `${member.xp} / ${member.xpForNextLevel} XP`;
  xpLabels.append(xpTitle, xpText);
  const xpTrack = document.createElement("div");
  xpTrack.className = "bar-track";
  const xpFill = document.createElement("div");
  xpFill.className = "bar-fill bar-fill-xp";
  xpFill.style.width = `${xpPct}%`;
  xpTrack.append(xpFill);
  xpBlock.append(xpLabels, xpTrack);

  vitalBars.append(hpBlock, xpBlock);

  // 6 Core Stats
  const statLine = document.createElement("div");
  statLine.className = "stat-line";
  const statPairs = [
    ["STR", member.stats.str],
    ["END", member.stats.end],
    ["VIT", member.stats.vit],
    ["INT", member.stats.int],
    ["WIS", member.stats.wis],
    ["DIS", member.stats.dis],
  ];
  for (const [label, val] of statPairs) {
    const cell = document.createElement("div");
    const cellLabel = document.createElement("span");
    cellLabel.className = "stat-cell-label";
    cellLabel.textContent = String(label);
    const cellVal = document.createElement("span");
    cellVal.className = "stat-cell-val";
    cellVal.textContent = String(val);
    cell.append(cellLabel, cellVal);
    statLine.append(cell);
  }

  // Economy & Streak Chips
  const pillsRow = document.createElement("div");
  pillsRow.className = "meta-pills-row";
  const goldPill = document.createElement("span");
  goldPill.className = "meta-pill";
  goldPill.textContent = `${member.gold} Gold`;
  const streakPill = document.createElement("span");
  streakPill.className = "meta-pill";
  streakPill.textContent = `${member.streakDays}-day streak`;
  pillsRow.append(goldPill, streakPill);

  card.append(header, vitalBars, statLine, pillsRow);

  if (member.isCurrentUser && potionStatus) {
    const potionRow = document.createElement("div");
    potionRow.className = "member-potion-row";

    const potionBtn = document.createElement("button");
    potionBtn.type = "button";
    potionBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
    potionBtn.textContent = "Drink Potion (100g → +30 HP)";
    potionBtn.disabled = !potionStatus.canDrink;

    const potionNote = document.createElement("span");
    potionNote.className = "adventurer-class";
    potionNote.textContent = potionStatus.canDrink
      ? "Emergency heal ready (48h cooldown)"
      : potionStatus.reason || "Potion unavailable";

    potionBtn.addEventListener("click", () => {
      triggerPotionDrink((msg, isErr) => {
        liveHpNotice = msg;
        liveHpNoticeIsError = isErr;
        potionNote.textContent = msg;
      }, potionBtn);
    });

    potionRow.append(potionBtn, potionNote);
    card.append(potionRow);
  }

  return card;
}

function buildWaitingSlotCard(party) {
  const card = document.createElement("article");
  card.className = "waiting-slot-card";

  const title = document.createElement("h3");
  title.textContent = "Waiting for Player 2";

  const lead = document.createElement("p");
  lead.className = "party-form-hint";
  lead.textContent =
    "Your friend has not joined this party yet. Send them your invite code or invite link:";

  const codeBox = document.createElement("div");
  codeBox.className = "waiting-code-box";
  const codeText = document.createElement("span");
  codeText.className = "waiting-code-text";
  codeText.textContent = party.inviteCode;

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  copyBtn.textContent = "Copy Code";
  copyBtn.addEventListener("click", () =>
    copyTextWithButtonFeedback(party.inviteCode, copyBtn, "Copy Code"),
  );
  codeBox.append(codeText, copyBtn);

  const steps = document.createElement("ol");
  steps.className = "waiting-steps";
  const stepTexts = [
    "Send your friend the invite link (or invite code above).",
    "Have them click Sign in with Google on this site.",
    "They paste the invite code once—and both sheets sync side-by-side.",
  ];
  for (const text of stepTexts) {
    const li = document.createElement("li");
    li.textContent = text;
    steps.append(li);
  }

  card.append(title, lead, codeBox, steps);
  return card;
}

function buildWeeklyChallengePanel(challengeData) {
  const panel = document.createElement("section");
  panel.className = "challenge-panel";
  panel.setAttribute("aria-live", "polite");

  const presets = Array.isArray(challengeData?.presets)
    ? challengeData.presets
    : [];
  const active = challengeData?.activeChallenge || null;

  if (active) {
    const top = document.createElement("div");
    top.className = "boss-top";

    const nameEl = document.createElement("span");
    nameEl.className = "boss-name";
    nameEl.textContent = `Weekly Challenge: ${active.title}`;

    const scoreEl = document.createElement("span");
    scoreEl.className = "boss-hp-text";
    scoreEl.textContent =
      active.mode === "coop"
        ? `${active.sharedNetPoints.toLocaleString()} / ${active.targetPoints.toLocaleString()} pts (${active.progressPct}%)`
        : `Target: ${active.targetPoints.toLocaleString()} pts (${active.progressPct}% lead)`;

    top.append(nameEl, scoreEl);

    const metaRow = document.createElement("div");
    metaRow.className = "challenge-head-meta";

    const modeBadge = document.createElement("span");
    modeBadge.className = `challenge-badge ${
      active.mode === "pvp" ? "is-pvp" : "is-coop"
    }`;
    modeBadge.textContent =
      active.mode === "pvp" ? "1v1 PVP DUEL" : "CO-OP CHALLENGE";
    metaRow.append(modeBadge);

    for (const stat of active.targetStats || []) {
      const chip = document.createElement("span");
      chip.className = "stat-chip";
      chip.textContent = stat;
      metaRow.append(chip);
    }

    const datesSpan = document.createElement("span");
    datesSpan.className = "section-note";
    datesSpan.textContent = `${active.weekStart} → ${active.weekEnd}`;
    metaRow.append(datesSpan);

    if (active.mode === "pvp" && active.goldWager > 0) {
      const wagerChip = document.createElement("span");
      wagerChip.className = "stat-chip";
      wagerChip.textContent = `Wager: ${active.goldWager}g`;
      metaRow.append(wagerChip);
    }

    const rewardSpan = document.createElement("span");
    rewardSpan.className = "section-note";
    rewardSpan.textContent =
      active.mode === "pvp"
        ? `Winner Reward: +${active.rewardPreview.gold}g${active.goldWager > 0 ? ` (+${active.goldWager}g wager)` : ""} · +${active.rewardPreview.xp} XP`
        : `Co-op Reward: +${active.rewardPreview.gold}g · +${active.rewardPreview.xp} XP each`;
    metaRow.append(rewardSpan);

    panel.append(top, metaRow);

    if (active.mode === "coop") {
      const track = document.createElement("div");
      track.className = "bar-track";
      const fill = document.createElement("div");
      fill.className = `bar-fill ${active.targetMet ? "bar-fill-xp" : "bar-fill-boss"}`;
      fill.style.width = `${active.progressPct}%`;
      track.append(fill);
      panel.append(track);
    }

    const trackList = document.createElement("div");
    trackList.className = "pvp-track-list";
    for (const contrib of active.contributions || []) {
      const row = document.createElement("div");
      row.className = "pvp-track-row";

      const labels = document.createElement("div");
      labels.className = "pvp-track-labels";
      const leftLabel = document.createElement("span");
      leftLabel.textContent = contrib.isCurrentUser
        ? `${contrib.displayName} (You)`
        : contrib.displayName;
      const rightLabel = document.createElement("span");
      rightLabel.textContent =
        contrib.penaltyPoints > 0
          ? `${contrib.netPoints} / ${active.targetPoints} pts (-${contrib.penaltyPoints} Fallen setback)`
          : `${contrib.netPoints} / ${active.targetPoints} pts`;
      labels.append(leftLabel, rightLabel);

      const barTrack = document.createElement("div");
      barTrack.className = "bar-track";
      const barFill = document.createElement("div");
      barFill.className = `bar-fill ${
        contrib.isCurrentUser ? "bar-fill-xp" : "bar-fill-boss"
      }`;
      barFill.style.width = `${contrib.progressPct}%`;
      barTrack.append(barFill);

      row.append(labels, barTrack);
      trackList.append(row);
    }
    panel.append(trackList);

    const feedback = document.createElement("p");
    feedback.className = "inline-feedback";
    if (liveChallengeNotice) {
      feedback.classList.add(liveChallengeNoticeIsError ? "is-error" : "is-ok");
      feedback.textContent = liveChallengeNotice;
    }

    const actions = document.createElement("div");
    actions.className = "vault-actions";
    actions.style.marginTop = "14px";

    let confirmSettle = false;
    let settleTimer = null;
    const settleBtn = document.createElement("button");
    settleBtn.type = "button";
    settleBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
    settleBtn.textContent = "Settle Challenge";

    settleBtn.addEventListener("click", async () => {
      if (active.mode === "coop" && !active.targetMet && !confirmSettle) {
        confirmSettle = true;
        settleBtn.textContent = "Target Not Met — Settle Anyway?";
        settleTimer = window.setTimeout(() => {
          confirmSettle = false;
          settleBtn.textContent = "Settle Challenge";
        }, 3500);
        return;
      }

      if (settleTimer) window.clearTimeout(settleTimer);
      settleBtn.disabled = true;
      settleBtn.textContent = "Settling...";
      feedback.className = "inline-feedback";
      feedback.textContent = "";

      try {
        const res = await fetch(`/api/challenges/${active.id}/settle`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ action: "settle" }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          feedback.classList.add("is-error");
          feedback.textContent = data.error || "Failed to settle challenge.";
          return;
        }
        liveChallengeNotice = data.summary || "Challenge settled.";
        liveChallengeNoticeIsError = data.status === "failed";
        await refreshLiveGameplay();
      } catch {
        feedback.classList.add("is-error");
        feedback.textContent = "Network error while settling challenge.";
      } finally {
        settleBtn.disabled = false;
        settleBtn.textContent = "Settle Challenge";
      }
    });

    let confirmCancel = false;
    let cancelTimer = null;
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "pixel-btn pixel-btn-ghost pixel-btn-sm";
    cancelBtn.textContent = "Cancel";

    cancelBtn.addEventListener("click", async () => {
      if (!confirmCancel) {
        confirmCancel = true;
        cancelBtn.textContent = "Confirm Cancel?";
        cancelTimer = window.setTimeout(() => {
          confirmCancel = false;
          cancelBtn.textContent = "Cancel";
        }, 3500);
        return;
      }

      if (cancelTimer) window.clearTimeout(cancelTimer);
      cancelBtn.disabled = true;
      cancelBtn.textContent = "Cancelling...";
      try {
        const res = await fetch(`/api/challenges/${active.id}/settle`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ action: "cancel" }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          feedback.classList.add("is-error");
          feedback.textContent = data.error || "Failed to cancel challenge.";
          return;
        }
        liveChallengeNotice = data.summary || "Challenge cancelled.";
        liveChallengeNoticeIsError = false;
        await refreshLiveGameplay();
      } catch {
        feedback.classList.add("is-error");
        feedback.textContent = "Network error while cancelling challenge.";
      } finally {
        cancelBtn.disabled = false;
        cancelBtn.textContent = "Cancel";
      }
    });

    actions.append(settleBtn, cancelBtn);
    panel.append(actions, feedback);
    return panel;
  }

  // No active challenge -> show Launcher Form
  const top = document.createElement("div");
  top.className = "boss-top";
  const heading = document.createElement("span");
  heading.className = "boss-name";
  heading.textContent = "Launch Stat-Driven Weekly Challenge";
  const subTag = document.createElement("span");
  subTag.className = "section-note";
  subTag.textContent = "Quests matching target stats automatically score Challenge pts";
  top.append(heading, subTag);
  panel.append(top);

  const form = document.createElement("form");
  const grid = document.createElement("div");
  grid.className = "challenge-form-grid";

  const presetOptions = presets.map((p) => [
    p.id,
    `${p.title} (${p.targetStats.join("+")} · ${p.mode.toUpperCase()})`,
  ]);
  presetOptions.push(["custom", "Custom Challenge"]);

  const defaultPreset = presets[0] || {
    id: "arcane_cs_sprint",
    title: "Arcane CS Sprint",
    mode: "coop",
    targetStats: ["INT", "DIS"],
    targetPoints: 180,
  };

  const presetField = createField("challenge-preset", "Archetype Preset", {
    tag: "select",
    options: presetOptions,
    value: defaultPreset.id,
  });

  const titleField = createField("challenge-title", "Challenge Title", {
    value: defaultPreset.title,
    placeholder: "e.g. Arcane CS Sprint",
    required: true,
  });

  const modeField = createField("challenge-mode", "Mode", {
    tag: "select",
    options: [
      ["coop", "Co-op (Shared Target)"],
      ["pvp", "1v1 PvP Duel"],
    ],
    value: defaultPreset.mode,
  });

  const targetField = createField("challenge-target", "Target Points", {
    type: "number",
    min: 40,
    max: 2000,
    value: defaultPreset.targetPoints,
    required: true,
  });

  const wagerField = createField("challenge-wager", "PvP Gold Wager", {
    type: "number",
    min: 0,
    max: 500,
    value: 0,
  });
  wagerField.group.hidden = defaultPreset.mode !== "pvp";

  const durationField = createField("challenge-duration", "Days (3–14)", {
    type: "number",
    min: 3,
    max: 14,
    value: 7,
    required: true,
  });

  grid.append(
    presetField.group,
    titleField.group,
    modeField.group,
    targetField.group,
    wagerField.group,
    durationField.group,
  );

  // Target Stat Checkboxes
  const statsGroup = document.createElement("div");
  statsGroup.className = "field-group";
  const statsLabel = document.createElement("span");
  statsLabel.className = "field-label";
  statsLabel.textContent = "Target Stats (1–6)";
  const statsGrid = document.createElement("div");
  statsGrid.className = "stat-check-grid";

  const statCheckboxes = new Map();
  for (const [statCode] of CORE_STAT_OPTIONS) {
    const pillLabel = document.createElement("label");
    pillLabel.className = "stat-check-pill";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = statCode;
    checkbox.checked = (defaultPreset.targetStats || []).includes(statCode);
    statCheckboxes.set(statCode, checkbox);
    const codeText = document.createElement("span");
    codeText.textContent = statCode;
    pillLabel.append(checkbox, codeText);
    statsGrid.append(pillLabel);
  }
  statsGroup.append(statsLabel, statsGrid);

  modeField.control.addEventListener("change", () => {
    wagerField.group.hidden = modeField.control.value !== "pvp";
    if (modeField.control.value !== "pvp") {
      wagerField.control.value = "0";
    }
  });

  presetField.control.addEventListener("change", () => {
    const chosen = presets.find((p) => p.id === presetField.control.value);
    if (!chosen) return;
    titleField.control.value = chosen.title;
    modeField.control.value = chosen.mode;
    targetField.control.value = String(chosen.targetPoints);
    wagerField.group.hidden = chosen.mode !== "pvp";
    if (chosen.mode !== "pvp") wagerField.control.value = "0";
    for (const [statCode, cb] of statCheckboxes.entries()) {
      cb.checked = chosen.targetStats.includes(statCode);
    }
  });

  const feedback = document.createElement("p");
  feedback.className = "inline-feedback";
  if (liveChallengeNotice) {
    feedback.classList.add(liveChallengeNoticeIsError ? "is-error" : "is-ok");
    feedback.textContent = liveChallengeNotice;
  }

  const submitBtn = document.createElement("button");
  submitBtn.type = "submit";
  submitBtn.className = "pixel-btn pixel-btn-primary pixel-btn-sm";
  submitBtn.textContent = "Launch Weekly Challenge";

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const chosenStats = [];
    for (const [statCode, cb] of statCheckboxes.entries()) {
      if (cb.checked) chosenStats.push(statCode);
    }
    if (chosenStats.length === 0) {
      feedback.className = "inline-feedback is-error";
      feedback.textContent = "Select at least one Target Stat.";
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Launching...";
    feedback.className = "inline-feedback";
    feedback.textContent = "";

    const payload = {
      title: titleField.control.value.trim(),
      mode: modeField.control.value,
      targetStats: chosenStats,
      targetPoints: Number(targetField.control.value),
      goldWager:
        modeField.control.value === "pvp" ? Number(wagerField.control.value || 0) : 0,
      durationDays: Number(durationField.control.value || 7),
    };
    if (presetField.control.value !== "custom") {
      payload.presetId = presetField.control.value;
    }

    try {
      const res = await fetch("/api/challenges", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        feedback.classList.add("is-error");
        feedback.textContent = data.error || "Could not launch challenge.";
        return;
      }

      liveChallengeNotice = `Launched "${data.activeChallenge.title}" (${chosenStats.join("+")})!`;
      liveChallengeNoticeIsError = false;
      await refreshLiveGameplay();
    } catch {
      feedback.classList.add("is-error");
      feedback.textContent = "Network error while launching challenge.";
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Launch Weekly Challenge";
    }
  });

  form.append(grid, statsGroup, submitBtn, feedback);
  panel.append(form);
  return panel;
}

function buildActionDeck(currentUser, potionStatus) {
  const deck = document.createElement("div");
  deck.className = "action-deck-grid";

  // Card 1: Log Real-Life Quest
  const questCard = document.createElement("article");
  questCard.className = "party-form-card action-card";

  const qHeading = document.createElement("h3");
  qHeading.textContent = "Log Real-Life Quest";
  const qHint = document.createElement("p");
  qHint.className = "party-form-hint";
  qHint.style.marginBottom = "4px";
  qHint.textContent =
    "Record a completed task, workout, nutrition goal, or study sprint directly to D1.";

  const qForm = document.createElement("form");
  const qTitleField = createField("quest-title", "Quest Title", {
    placeholder: "e.g. Upper Push 14 sets or Complete D1 Sync Spec",
    required: true,
  });

  const qGrid = document.createElement("div");
  qGrid.className = "challenge-form-grid";
  const qPrimaryField = createField("quest-primary-stat", "Primary Stat", {
    tag: "select",
    options: CORE_STAT_OPTIONS,
    value: "INT",
  });
  const qSecondaryField = createField("quest-secondary-stat", "Secondary Stat (Optional)", {
    tag: "select",
    options: [["", "None"], ...CORE_STAT_OPTIONS],
    value: "",
  });
  qGrid.append(qPrimaryField.group, qSecondaryField.group);

  const qDiffOptions = Object.entries(QUEST_DIFFICULTY_META).map(([k, m]) => [
    k,
    m.label,
  ]);
  const qDiffField = createField("quest-difficulty", "Difficulty", {
    tag: "select",
    options: qDiffOptions,
    value: "medium",
  });

  const qNotesField = createField("quest-notes", "Notes (Optional)", {
    placeholder: "e.g. Hit all working sets cleanly",
  });

  const previewBox = document.createElement("div");
  previewBox.className = "quest-reward-preview";

  function updateQuestPreview() {
    const meta =
      QUEST_DIFFICULTY_META[qDiffField.control.value] || QUEST_DIFFICULTY_META.medium;
    const pStat = qPrimaryField.control.value;
    const sStat = qSecondaryField.control.value;
    const streakGold =
      currentUser.streakDays >= 5 ? Math.round(meta.gold * 1.25) : meta.gold;
    const bonusNote = currentUser.streakDays >= 5 ? " (includes +25% 5d streak!)" : "";
    let extraNote = "";
    if (sStat && sStat !== pStat && meta.secondary > 0) {
      extraNote += ` · +${meta.secondary} ${sStat}`;
    }
    if (qDiffField.control.value !== "trivial") {
      if (pStat === "VIT") extraNote += " · +10 VIT HP heal/day";
      else if (pStat === "STR" || pStat === "END") extraNote += " · +5 Training HP heal/day";
    }
    previewBox.textContent = `Reward: +${meta.xp} XP · +${streakGold} Gold${bonusNote} · +${meta.primary} ${pStat}${extraNote} · up to +${meta.challenge} Challenge pts`;
  }
  qPrimaryField.control.addEventListener("change", updateQuestPreview);
  qSecondaryField.control.addEventListener("change", updateQuestPreview);
  qDiffField.control.addEventListener("change", updateQuestPreview);
  updateQuestPreview();

  const qFeedback = document.createElement("p");
  qFeedback.className = "inline-feedback";
  if (liveQuestNotice) {
    qFeedback.classList.add(liveQuestNoticeIsError ? "is-error" : "is-ok");
    qFeedback.textContent = liveQuestNotice;
  }

  const qActions = document.createElement("div");
  qActions.className = "vault-actions";

  const qSubmitBtn = document.createElement("button");
  qSubmitBtn.type = "submit";
  qSubmitBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  qSubmitBtn.textContent = "Complete Quest";

  const aiJudgeBtn = document.createElement("button");
  aiJudgeBtn.type = "button";
  aiJudgeBtn.className = "pixel-btn pixel-btn-primary pixel-btn-sm";
  aiJudgeBtn.textContent = "Judge & Log with AI";

  qActions.append(qSubmitBtn, aiJudgeBtn);

  aiJudgeBtn.addEventListener("click", async () => {
    const titleVal = qTitleField.control.value.trim();
    if (titleVal.length < 2) {
      qFeedback.className = "inline-feedback is-error";
      qFeedback.textContent =
        "Enter a quest title (min 2 characters) for AI Judge evaluation.";
      return;
    }

    aiJudgeBtn.disabled = true;
    qSubmitBtn.disabled = true;
    aiJudgeBtn.textContent = "Judging with AI...";
    qFeedback.className = "inline-feedback";
    qFeedback.textContent = "";

    try {
      const res = await fetch("/api/ai/evaluate-quest", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          title: titleVal,
          details: qNotesField.control.value.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        qFeedback.className = "inline-feedback is-error";
        qFeedback.textContent =
          data.error || `AI Quest Judge failed (HTTP ${res.status}).`;
        return;
      }

      if (!data.accepted) {
        const reason =
          data.verdict?.reasoning ||
          "AI Judge rejected this entry (insufficient effort or spam).";
        qFeedback.className = "inline-feedback is-error";
        qFeedback.textContent = `Rejected: ${reason}`;
        liveQuestNotice = "";
        liveQuestNoticeIsError = false;
        return;
      }

      const v = data.verdict || {};
      const pr = data.progression || {};
      const parts = [
        `[${String(v.difficulty || "easy").toUpperCase()}]`,
        `+${pr.xpAwarded ?? 0} XP`,
        `+${pr.goldAwarded ?? 0} Gold`,
        `+${pr.primaryStatGain ?? 0} ${pr.primaryStat || v.primaryStat}`,
      ];
      if (pr.secondaryStat && pr.secondaryStatGain > 0) {
        parts.push(`+${pr.secondaryStatGain} ${pr.secondaryStat}`);
      }
      if (pr.challengePoints > 0) {
        parts.push(`+${pr.challengePoints} Challenge pts`);
      }
      if (pr.hpRecovered > 0) {
        parts.push(`+${pr.hpRecovered} HP healed`);
      }
      if (data.capped) {
        parts.push("daily 300 AI XP cap");
      }
      if (pr.levelsGained > 0) {
        parts.push(`LEVEL UP -> LVL ${pr.level}!`);
      }
      const flavorNote = v.rpgFlavor ? ` — "${v.rpgFlavor}"` : "";
      liveQuestNotice = `AI Judge (${data.model || "BYOK"}): ${parts.join(" · ")} (${v.reasoning || "Approved"})${flavorNote}`;
      liveQuestNoticeIsError = false;
      await refreshLiveGameplay();
    } catch {
      qFeedback.className = "inline-feedback is-error";
      qFeedback.textContent = "Network error while contacting AI Quest Judge.";
    } finally {
      aiJudgeBtn.disabled = false;
      qSubmitBtn.disabled = false;
      aiJudgeBtn.textContent = "Judge & Log with AI";
    }
  });

  qForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pStat = qPrimaryField.control.value;
    const sStat = qSecondaryField.control.value;
    if (sStat && sStat === pStat) {
      qFeedback.className = "inline-feedback is-error";
      qFeedback.textContent = "Secondary stat must differ from Primary stat.";
      return;
    }

    qSubmitBtn.disabled = true;
    aiJudgeBtn.disabled = true;
    qSubmitBtn.textContent = "Saving...";
    qFeedback.className = "inline-feedback";
    qFeedback.textContent = "";

    try {
      const res = await fetch("/api/quests", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          title: qTitleField.control.value.trim(),
          primaryStat: pStat,
          secondaryStat: sStat || null,
          difficulty: qDiffField.control.value,
          notes: qNotesField.control.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        qFeedback.className = "inline-feedback is-error";
        qFeedback.textContent = data.error || "Could not log quest.";
        return;
      }

      const pr = data.progression;
      const parts = [
        `+${pr.xpAwarded} XP`,
        `+${pr.goldAwarded} Gold`,
        `+${pr.primaryStatGain} ${pr.primaryStat}`,
      ];
      if (pr.challengePoints > 0) parts.push(`+${pr.challengePoints} Challenge pts`);
      if (pr.hpRecovered > 0) parts.push(`+${pr.hpRecovered} HP healed`);
      if (pr.levelsGained > 0) parts.push(`LEVEL UP -> LVL ${pr.level}!`);
      liveQuestNotice = `Logged "${data.activity.title}": ${parts.join(" · ")}`;
      liveQuestNoticeIsError = false;
      await refreshLiveGameplay();
    } catch {
      qFeedback.classList.add("is-error");
      qFeedback.textContent = "Network error while saving quest.";
    } finally {
      qSubmitBtn.disabled = false;
      aiJudgeBtn.disabled = false;
      qSubmitBtn.textContent = "Complete Quest";
    }
  });

  qForm.append(
    qTitleField.group,
    qGrid,
    qDiffField.group,
    qNotesField.group,
    previewBox,
    qActions,
    qFeedback,
  );
  questCard.append(qHeading, qHint, qForm);

  // Card 2: Hardcore HP Accountability & Potion
  const hpCard = document.createElement("article");
  hpCard.className = "party-form-card action-card";

  const hpHeading = document.createElement("h3");
  hpHeading.textContent = "Hardcore HP & Healing Potion";
  const hpHint = document.createElement("p");
  hpHint.className = "party-form-hint";
  hpHint.style.marginBottom = "4px";
  hpHint.textContent =
    "Missed commitments cost real HP; 0 HP triggers the -30% Gold Fallen Penalty (levels & gear are always safe).";

  const hpStatusBox = document.createElement("div");
  hpStatusBox.className = "hp-status-box";
  const statusLine1 = document.createElement("div");
  statusLine1.className = "hp-status-line";
  const hpStrong = document.createElement("strong");
  hpStrong.style.color = "var(--gold-bright)";
  hpStrong.textContent = `HP: ${currentUser.hp} / ${currentUser.maxHp} · Gold: ${currentUser.gold}g`;
  const streakSpan = document.createElement("span");
  streakSpan.textContent = `Streak: ${currentUser.streakDays}d`;
  statusLine1.append(hpStrong, streakSpan);

  const statusLine2 = document.createElement("div");
  statusLine2.textContent = potionStatus?.canDrink
    ? "Potion Ready: Spend 100 Gold to restore +30 HP (48h cooldown)."
    : `Potion: ${potionStatus?.reason || "Unavailable"}`;

  const statusLine3 = document.createElement("div");
  statusLine3.style.color = "var(--ink-ash)";
  statusLine3.textContent =
    "Daily missed cap: -45 HP/day · Planned rest cap: 2 per 7 days · Falling to 0 HP revives at 50 HP.";

  hpStatusBox.append(statusLine1, statusLine2, statusLine3);

  const hpFeedback = document.createElement("p");
  hpFeedback.className = "inline-feedback";
  if (liveHpNotice) {
    hpFeedback.classList.add(liveHpNoticeIsError ? "is-error" : "is-ok");
    hpFeedback.textContent = liveHpNotice;
  }

  const hpButtons = document.createElement("div");
  hpButtons.className = "hp-action-grid";

  const potionDeckBtn = document.createElement("button");
  potionDeckBtn.type = "button";
  potionDeckBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  potionDeckBtn.textContent = "Drink Potion (100g → +30 HP)";
  potionDeckBtn.disabled = !potionStatus?.canDrink;
  potionDeckBtn.addEventListener("click", () => {
    triggerPotionDrink((msg, isErr) => {
      hpFeedback.className = `inline-feedback ${isErr ? "is-error" : "is-ok"}`;
      hpFeedback.textContent = msg;
    }, potionDeckBtn);
  });

  async function submitHpEvent(eventType, btnEl, defaultText) {
    btnEl.disabled = true;
    btnEl.textContent = "Applying...";
    hpFeedback.className = "inline-feedback";
    hpFeedback.textContent = "";

    try {
      const res = await fetch("/api/hp/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ eventType, count: 1 }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        hpFeedback.classList.add("is-error");
        hpFeedback.textContent = data.error || "Could not record HP event.";
        return;
      }

      if (data.fallen) {
        let fallbackMsg = `0 HP FALLEN! Lost ${data.goldLost} Gold (-30%), streak reset, revived at ${data.hpAfter} HP.`;
        if (data.challengeSetback) {
          fallbackMsg +=
            data.challengeSetback.mode === "coop"
              ? ` Co-op setback: -${data.challengeSetback.points} pts.`
              : ` PvP rival gained +${data.challengeSetback.points} bonus pts!`;
        }
        liveHpNotice = fallbackMsg;
        liveHpNoticeIsError = true;
      } else if (eventType === "rest_grace") {
        liveHpNotice = `Planned Rest Day logged for ${data.eventDate} (0 HP penalty).`;
        liveHpNoticeIsError = false;
      } else {
        liveHpNotice = `Recorded ${HP_REASON_LABELS[eventType] || eventType}: ${data.deltaHp} HP (now ${data.hpAfter} HP).`;
        liveHpNoticeIsError = true;
      }
      await refreshLiveGameplay();
    } catch {
      hpFeedback.classList.add("is-error");
      hpFeedback.textContent = "Network error while recording HP event.";
    } finally {
      btnEl.disabled = false;
      btnEl.textContent = defaultText;
    }
  }

  let confirmMissed = false;
  let missedTimer = null;
  const missedBtn = document.createElement("button");
  missedBtn.type = "button";
  missedBtn.className = "pixel-btn pixel-btn-primary pixel-btn-sm";
  missedBtn.textContent = "Missed Daily (−15 HP)";
  missedBtn.addEventListener("click", () => {
    if (!confirmMissed) {
      confirmMissed = true;
      missedBtn.textContent = "Confirm −15 HP?";
      missedTimer = window.setTimeout(() => {
        confirmMissed = false;
        missedBtn.textContent = "Missed Daily (−15 HP)";
      }, 3500);
      return;
    }
    if (missedTimer) window.clearTimeout(missedTimer);
    confirmMissed = false;
    submitHpEvent("missed_daily", missedBtn, "Missed Daily (−15 HP)");
  });

  let confirmGhost = false;
  let ghostTimer = null;
  const ghostBtn = document.createElement("button");
  ghostBtn.type = "button";
  ghostBtn.className = "pixel-btn pixel-btn-ghost pixel-btn-sm";
  ghostBtn.textContent = "Ghost Day (−10 HP)";
  ghostBtn.addEventListener("click", () => {
    if (!confirmGhost) {
      confirmGhost = true;
      ghostBtn.textContent = "Confirm −10 HP?";
      ghostTimer = window.setTimeout(() => {
        confirmGhost = false;
        ghostBtn.textContent = "Ghost Day (−10 HP)";
      }, 3500);
      return;
    }
    if (ghostTimer) window.clearTimeout(ghostTimer);
    confirmGhost = false;
    submitHpEvent("ghost_day", ghostBtn, "Ghost Day (−10 HP)");
  });

  const restBtn = document.createElement("button");
  restBtn.type = "button";
  restBtn.className = "pixel-btn pixel-btn-ghost pixel-btn-sm";
  restBtn.textContent = "Planned Rest (0 HP)";
  restBtn.addEventListener("click", () =>
    submitHpEvent("rest_grace", restBtn, "Planned Rest (0 HP)"),
  );

  hpButtons.append(potionDeckBtn, missedBtn, ghostBtn, restBtn);
  hpCard.append(hpHeading, hpHint, hpStatusBox, hpButtons, hpFeedback);

  deck.append(questCard, hpCard);
  return deck;
}

function buildLiveFeeds(questsData, challengeData, syncRunsData) {
  const fragment = document.createDocumentFragment();
  const split = document.createElement("div");
  split.className = "feed-split-grid";

  // Recent Party Quests
  const questFeedPanel = document.createElement("div");
  questFeedPanel.className = "sync-feed";
  const questTitle = document.createElement("h3");
  questTitle.className = "sync-feed-title";
  questTitle.textContent = "Recent Party Quests";
  const questUl = document.createElement("ul");
  questUl.className = "sync-feed-list";

  const activities = Array.isArray(questsData?.activities)
    ? questsData.activities
    : [];
  if (activities.length === 0) {
    const emptyLi = document.createElement("li");
    emptyLi.className = "sync-feed-item";
    emptyLi.textContent =
      "No quests logged yet. Complete your first real-life quest above!";
    questUl.append(emptyLi);
  } else {
    for (const act of activities.slice(0, 10)) {
      const li = document.createElement("li");
      li.className = "sync-feed-item";

      const left = document.createElement("span");
      const tag = document.createElement("span");
      tag.className = "sync-feed-tag";
      const rawSource = String(act.source || "manual").toLowerCase();
      const sourceLabel =
        rawSource === "google_docs"
          ? "DOCS"
          : rawSource === "google_sheets"
            ? "SHEETS"
            : rawSource === "obsidian_drive"
              ? "OBSIDIAN"
              : rawSource === "notion"
                ? "NOTION"
                : rawSource === "hevy"
                  ? "HEVY"
                  : rawSource === "health_webhook"
                    ? "HEALTH"
                    : rawSource.toUpperCase();
      const aiTag = act.scoringMode === "ai_evaluated" ? " [AI]" : "";
      tag.textContent = `[${sourceLabel}]${aiTag}`;
      const statStr = act.secondaryStat
        ? `${act.primaryStat}+${act.secondaryStat}`
        : act.primaryStat;
      left.append(
        tag,
        ` ${act.displayName}: ${act.title} (${statStr})`,
      );
      if (act.notes) {
        li.title = act.notes;
      }

      const right = document.createElement("span");
      right.className = "feed-delta-pos";
      const ptsPart =
        act.challengePoints > 0 ? ` · +${act.challengePoints} pts` : "";
      right.textContent = `+${act.xpAwarded} XP · +${act.goldAwarded}g${ptsPart} · ${act.occurredOn}`;

      li.append(left, right);
      questUl.append(li);
    }
  }
  questFeedPanel.append(questTitle, questUl);

  // Hardcore HP Ledger
  const hpFeedPanel = document.createElement("div");
  hpFeedPanel.className = "sync-feed";
  const hpTitle = document.createElement("h3");
  hpTitle.className = "sync-feed-title";
  hpTitle.textContent = "Hardcore HP Ledger";
  const hpUl = document.createElement("ul");
  hpUl.className = "sync-feed-list";

  const ledger = Array.isArray(questsData?.hpLedger) ? questsData.hpLedger : [];
  if (ledger.length === 0) {
    const emptyLi = document.createElement("li");
    emptyLi.className = "sync-feed-item";
    emptyLi.textContent =
      "Clean record — no HP damage, potions, or rest days logged yet.";
    hpUl.append(emptyLi);
  } else {
    for (const entry of ledger.slice(0, 10)) {
      const li = document.createElement("li");
      li.className = "sync-feed-item";

      const left = document.createElement("span");
      const tag = document.createElement("span");
      tag.className = "sync-feed-tag";
      const label = HP_REASON_LABELS[entry.reason] || entry.reason.toUpperCase();
      tag.textContent = `[${label}]`;
      const goldNote =
        entry.goldLost > 0
          ? entry.reason === "potion"
            ? ` · -${entry.goldLost}g spent`
            : ` · -${entry.goldLost}g forfeited`
          : "";
      left.append(tag, ` ${entry.displayName}${goldNote} · ${entry.eventDate}`);

      const right = document.createElement("span");
      right.className =
        entry.deltaHp > 0
          ? "feed-delta-pos"
          : entry.deltaHp < 0
            ? "feed-delta-neg"
            : "";
      const signedDelta =
        entry.deltaHp > 0 ? `+${entry.deltaHp}` : String(entry.deltaHp);
      right.textContent = `${signedDelta} HP → ${entry.hpAfter} HP`;

      li.append(left, right);
      hpUl.append(li);
    }
  }
  hpFeedPanel.append(hpTitle, hpUl);

  split.append(questFeedPanel, hpFeedPanel);
  fragment.append(split);

  const recentChallenges = Array.isArray(challengeData?.recentChallenges)
    ? challengeData.recentChallenges
    : [];
  if (recentChallenges.length > 0) {
    const pastPanel = document.createElement("div");
    pastPanel.className = "sync-feed past-challenges-box";
    const pastTitle = document.createElement("h3");
    pastTitle.className = "sync-feed-title";
    pastTitle.textContent = "Past Weekly Challenges";
    const pastUl = document.createElement("ul");
    pastUl.className = "sync-feed-list";

    for (const past of recentChallenges) {
      const li = document.createElement("li");
      li.className = "sync-feed-item";
      const left = document.createElement("span");
      const tag = document.createElement("span");
      tag.className = "sync-feed-tag";
      tag.textContent = `[${String(past.status).toUpperCase()}]`;
      const winnerPart = past.winnerName ? ` · Winner: ${past.winnerName}` : "";
      left.append(
        tag,
        ` ${past.title} (${(past.targetStats || []).join("+")})${winnerPart}`,
      );
      const right = document.createElement("span");
      right.textContent = `${past.weekStart} → ${past.weekEnd}`;
      li.append(left, right);
      pastUl.append(li);
    }
    pastPanel.append(pastTitle, pastUl);
    fragment.append(pastPanel);
  }

  const syncRuns = Array.isArray(syncRunsData?.runs) ? syncRunsData.runs : [];
  if (syncRuns.length > 0) {
    const runsPanel = document.createElement("div");
    runsPanel.className = "sync-feed";
    runsPanel.style.marginTop = recentChallenges.length > 0 ? "18px" : "0";
    const runsTitle = document.createElement("h3");
    runsTitle.className = "sync-feed-title";
    runsTitle.textContent = "Recent Sync Runs";
    const runsUl = document.createElement("ul");
    runsUl.className = "sync-feed-list";

    for (const run of syncRuns.slice(0, 6)) {
      const li = document.createElement("li");
      li.className = "sync-feed-item";

      const s = run.summary || {};
      const provider =
        s.provider === "obsidian_drive"
          ? "obsidian_drive"
          : s.provider === "drive_docs"
            ? "drive_docs"
            : s.provider === "hevy"
              ? "hevy"
              : s.provider === "health_webhook"
                ? "health_webhook"
                : s.provider === "ai_judge"
                  ? "ai_judge"
                  : "notion";

      const left = document.createElement("span");
      const provTag = document.createElement("span");
      provTag.className = "sync-feed-tag";
      provTag.textContent =
        provider === "obsidian_drive"
          ? "[OBSIDIAN] "
          : provider === "drive_docs"
            ? "[DOCS/SHEETS] "
            : provider === "hevy"
              ? "[HEVY] "
              : provider === "health_webhook"
                ? "[HEALTH] "
                : provider === "ai_judge"
                  ? "[AI JUDGE] "
                  : "[NOTION] ";

      const trigTag = document.createElement("span");
      trigTag.className = "sync-feed-tag";
      trigTag.textContent = `[${String(run.triggerType || "manual").toUpperCase()}]`;

      const statusBadgeSpan = document.createElement("span");
      const isOk = run.status === "ok";
      statusBadgeSpan.className = isOk
        ? "sync-run-status-ok"
        : "sync-run-status-err";
      statusBadgeSpan.textContent = isOk ? " OK" : " ERROR";

      let detail = "";
      if (isOk) {
        if (provider === "obsidian_drive") {
          detail = ` · ${s.notesIndexed ?? 0} notes indexed · ${run.eventsIngested ?? 0} activity · +${s.totalXpAwarded ?? 0} XP · +${s.totalGoldAwarded ?? 0}g`;
          if (s.deferredCount > 0) {
            detail += ` · ${s.deferredCount} deferred`;
          }
          if (s.cappedCount > 0) {
            detail += ` · daily cap hit`;
          }
        } else if (provider === "drive_docs") {
          detail = ` · ${s.docsScanned ?? 0} doc(s) · ${s.sheetsScanned ?? 0} sheet(s) · ${run.eventsIngested ?? 0} activity · +${s.totalXpAwarded ?? 0} XP · +${s.totalGoldAwarded ?? 0}g`;
          if (s.deferredCount > 0) {
            detail += ` · ${s.deferredCount} deferred`;
          }
          if (s.cappedCount > 0) {
            detail += ` · daily cap hit`;
          }
        } else if (provider === "hevy") {
          detail = ` · ${s.workoutsIngested ?? 0} workout(s) · ${s.totalSets ?? 0} sets · +${s.totalXpAwarded ?? 0} XP · +${s.totalGoldAwarded ?? 0}g`;
          if (s.totalHpRecovered > 0) {
            detail += ` · +${s.totalHpRecovered} HP`;
          }
          if (s.cappedCount > 0) {
            detail += ` · daily cap hit`;
          }
        } else if (provider === "health_webhook") {
          detail = ` · ${s.occurredOn || "daily"} · +${s.xpDelta ?? 0} XP · +${s.goldDelta ?? 0}g`;
          if (s.hpRecovered > 0) {
            detail += ` · +${s.hpRecovered} HP`;
          }
        } else if (provider === "ai_judge") {
          detail = ` · ${s.action || "eval"} · ${s.model || "BYOK"}${s.xpAwarded ? ` · +${s.xpAwarded} XP` : ""}${s.goldAwarded ? ` · +${s.goldAwarded}g` : ""}`;
        } else {
          detail = ` · ${run.eventsIngested ?? 0} quest(s) · +${s.totalXpAwarded ?? 0} XP · +${s.totalGoldAwarded ?? 0}g`;
          if (s.hpDamageDealt > 0) {
            detail += ` · -${s.hpDamageDealt} HP missed daily`;
          }
        }
      } else {
        detail = ` · ${s.error || "Sync failed"}`;
      }

      left.append(provTag, trigTag, statusBadgeSpan, detail);

      const right = document.createElement("span");
      right.textContent = formatUtcClock(run.startedAt);
      li.append(left, right);
      runsUl.append(li);
    }

    runsPanel.append(runsTitle, runsUl);
    fragment.append(runsPanel);
  }

  return fragment;
}

function buildGrimoirePanel(skillBookData) {
  const panel = document.createElement("section");
  panel.className = "grimoire-panel";

  const title = document.createElement("h3");
  title.className = "sync-feed-title";
  title.textContent = "The Grimoire · Obsidian Skill Book";
  panel.append(title);

  const conn = skillBookData?.connection || {};
  if (!conn.configured) {
    const prompt = document.createElement("p");
    prompt.className = "vault-key-note";
    prompt.textContent = conn.hasOAuthToken
      ? "Set your Obsidian Google Drive folder URL/ID in Integration Vault below, click Save Folders, and then click Sync Obsidian to index your Zettelkasten notes."
      : "Sign in with Google for Drive access, set your Obsidian Google Drive folder URL/ID in Integration Vault below, and click Sync Obsidian to build your Grimoire chapters.";
    panel.append(prompt);

    if (conn.lastError) {
      const errNote = document.createElement("p");
      errNote.className = "vault-error-note";
      errNote.textContent = `Last error: ${conn.lastError}`;
      panel.append(errNote);
    }
    return panel;
  }

  const totals = skillBookData?.totals || {};
  const totalsRow = document.createElement("div");
  totalsRow.style.display = "flex";
  totalsRow.style.flexWrap = "wrap";
  totalsRow.style.gap = "8px";
  totalsRow.style.marginBottom = "12px";

  const chips = [
    `${totals.totalNotes ?? 0} notes`,
    `${totals.permanentCount ?? 0} permanent`,
    `${totals.mocCount ?? 0} MOC`,
    `${totals.totalMasteryXp ?? 0} Mastery XP`,
    `${totals.totalWords ?? 0} words`,
    `${totals.totalWikilinks ?? 0} links`,
  ];
  for (const label of chips) {
    const chip = document.createElement("span");
    chip.className = "sync-feed-tag";
    chip.textContent = label;
    totalsRow.append(chip);
  }
  panel.append(totalsRow);

  if (conn.lastError) {
    const errNote = document.createElement("p");
    errNote.className = "vault-error-note";
    errNote.textContent = `Last sync error: ${conn.lastError}`;
    panel.append(errNote);
  }

  const chapters = Array.isArray(skillBookData?.chapters)
    ? skillBookData.chapters
    : [];
  if (chapters.length === 0) {
    const emptyNote = document.createElement("p");
    emptyNote.className = "vault-key-note";
    emptyNote.textContent =
      "No Markdown notes indexed yet. Click Sync Obsidian to scan your Google Drive folder (up to 250 XP/day).";
    panel.append(emptyNote);
  } else {
    const grid = document.createElement("div");
    grid.className = "grimoire-chapters-grid";

    for (const ch of chapters) {
      const card = document.createElement("div");
      card.className = "grimoire-chapter-card";

      const head = document.createElement("div");
      head.className = "grimoire-chapter-head";

      const nameEl = document.createElement("span");
      nameEl.className = "grimoire-chapter-name";
      nameEl.textContent = ch.domain || "General";

      const rankEl = document.createElement("span");
      rankEl.className = "sync-feed-tag";
      rankEl.textContent = ch.rankInfo?.rank || "Novice";

      head.append(nameEl, rankEl);

      const metaEl = document.createElement("div");
      metaEl.className = "grimoire-chapter-meta";
      let metaText = `${ch.masteryXp ?? 0} XP · ${ch.noteCount ?? 0} note(s) · ${ch.permanentCount ?? 0} perm · ${ch.mocCount ?? 0} MOC`;
      if (ch.rankInfo?.nextRank) {
        metaText += ` · Next: ${ch.rankInfo.nextRank} (${ch.rankInfo.nextRankXp} XP)`;
      }
      metaEl.textContent = metaText;

      const barTrack = document.createElement("div");
      barTrack.className = "bar-track";
      const barFill = document.createElement("div");
      barFill.className = "bar-fill bar-fill-xp";
      const pct = Math.max(
        0,
        Math.min(100, Number(ch.rankInfo?.progressPct ?? 0)),
      );
      barFill.style.width = `${pct}%`;
      barTrack.append(barFill);

      card.append(head, metaEl, barTrack);
      grid.append(card);
    }

    panel.append(grid);
  }

  const recentNotes = Array.isArray(skillBookData?.recentNotes)
    ? skillBookData.recentNotes
    : [];
  if (recentNotes.length > 0) {
    const notesTitle = document.createElement("h4");
    notesTitle.className = "sync-feed-title";
    notesTitle.style.marginTop = "14px";
    notesTitle.textContent = "Recent Indexed Notes";
    panel.append(notesTitle);

    const notesUl = document.createElement("ul");
    notesUl.className = "sync-feed-list";

    for (const note of recentNotes.slice(0, 8)) {
      const li = document.createElement("li");
      li.className = "sync-feed-item";

      const left = document.createElement("span");
      const rawType = String(note.noteType || "fleeting").toLowerCase();
      const noteType = ["permanent", "moc", "literature", "fleeting"].includes(
        rawType,
      )
        ? rawType
        : "fleeting";

      const badge = document.createElement("span");
      badge.className = `note-type-badge is-${noteType}`;
      badge.textContent = `[${noteType.toUpperCase()}]`;

      const titleSpan = document.createElement("span");
      titleSpan.textContent = ` ${note.title || note.filePath || "Untitled"}`;

      const metaSpan = document.createElement("span");
      metaSpan.textContent = ` · ${note.domain || "General"} · ${note.wordCount ?? 0}w · ${note.wikilinksCount ?? 0} links`;

      left.append(badge, titleSpan, metaSpan);

      const right = document.createElement("span");
      right.textContent = `+${note.masteryXp ?? 0} XP`;

      li.append(left, right);
      notesUl.append(li);
    }

    panel.append(notesUl);
  }

  return panel;
}

function buildDriveDocsPanel(driveDocsData) {
  const panel = document.createElement("section");
  panel.className = "grimoire-panel";

  const headRow = document.createElement("div");
  headRow.className = "grimoire-chapter-head";
  headRow.style.marginBottom = "8px";

  const title = document.createElement("h3");
  title.className = "sync-feed-title";
  title.style.marginBottom = "0";
  title.textContent = "Google Docs & Sheets Deliverables";
  headRow.append(title);

  const conn = driveDocsData?.connection || {};
  if (conn.configured) {
    const syncBtn = document.createElement("button");
    syncBtn.type = "button";
    syncBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
    syncBtn.textContent = "Sync Docs/Sheets";
    syncBtn.addEventListener("click", () =>
      triggerDriveDocsSync(syncBtn, "Sync Docs/Sheets"),
    );
    headRow.append(syncBtn);
  }
  panel.append(headRow);

  if (!conn.configured) {
    const prompt = document.createElement("p");
    prompt.className = "vault-key-note";
    prompt.textContent = conn.hasOAuthToken
      ? "Optional: paste a Google Docs / Sheets Drive folder URL or ID in BYOK Key Vault below, click Save Folders, and click Sync Docs/Sheets to earn XP from writing milestones (+150 net words) and checked habit/calorie sheets."
      : "Sign in with Google for Drive access and set your Docs/Sheets folder in BYOK Key Vault below to earn XP from Google Docs word milestones and Google Sheets CSV rows.";
    panel.append(prompt);

    if (conn.lastError) {
      const errNote = document.createElement("p");
      errNote.className = "vault-error-note";
      errNote.textContent = `Last error: ${conn.lastError}`;
      panel.append(errNote);
    }
    return panel;
  }

  const totals = driveDocsData?.totals || {};
  const totalsRow = document.createElement("div");
  totalsRow.style.display = "flex";
  totalsRow.style.flexWrap = "wrap";
  totalsRow.style.gap = "8px";
  totalsRow.style.marginBottom = "12px";

  const chips = [
    `${totals.docsCount ?? 0} docs`,
    `${totals.sheetsCount ?? 0} sheets`,
    `${totals.totalCreditedWords ?? 0} credited words`,
    `${totals.totalSheetRowsCompleted ?? 0} sheet rows`,
  ];
  for (const label of chips) {
    const chip = document.createElement("span");
    chip.className = "sync-feed-tag";
    chip.textContent = label;
    totalsRow.append(chip);
  }
  panel.append(totalsRow);

  if (conn.lastError) {
    const errNote = document.createElement("p");
    errNote.className = "vault-error-note";
    errNote.textContent = `Last sync error: ${conn.lastError}`;
    panel.append(errNote);
  }

  const files = Array.isArray(driveDocsData?.files)
    ? driveDocsData.files
    : [];
  if (files.length === 0) {
    const emptyNote = document.createElement("p");
    emptyNote.className = "vault-key-note";
    emptyNote.textContent =
      "No Google Docs or Sheets tracked yet. Click Sync Docs/Sheets to scan your deliverables folder (up to 250 XP/day).";
    panel.append(emptyNote);
    return panel;
  }

  const ul = document.createElement("ul");
  ul.className = "sync-feed-list";
  for (const file of files.slice(0, 8)) {
    const li = document.createElement("li");
    li.className = "sync-feed-item";

    const isSheet = file.fileKind === "google_sheet";
    const left = document.createElement("span");

    const badge = document.createElement("span");
    badge.className = `note-type-badge ${isSheet ? "is-sheet" : "is-doc"}`;
    badge.textContent = isSheet ? "[SHEET]" : "[DOC]";

    const nameSpan = document.createElement("span");
    nameSpan.textContent = ` ${file.title || file.filePath || "Untitled"}`;

    const right = document.createElement("span");
    right.textContent = isSheet
      ? `${file.completedRowsCount ?? 0} completed row(s)`
      : `${file.creditedWordCount ?? 0} credited / ${file.lastWordCount ?? 0} words`;

    left.append(badge, nameSpan);
    li.append(left, right);
    ul.append(li);
  }
  panel.append(ul);

  return panel;
}

function buildAiChroniclePanel() {
  const panel = document.createElement("section");
  panel.className = "grimoire-panel";

  const headRow = document.createElement("div");
  headRow.className = "grimoire-chapter-head";
  headRow.style.marginBottom = "8px";

  const title = document.createElement("h3");
  title.className = "sync-feed-title";
  title.style.marginBottom = "0";
  title.textContent = "AI Game Master · Daily Chronicle";

  const genBtn = document.createElement("button");
  genBtn.type = "button";
  genBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  genBtn.textContent = "Generate Daily Recap";

  const feedback = document.createElement("p");
  feedback.className = "inline-feedback";

  genBtn.addEventListener("click", async () => {
    genBtn.disabled = true;
    genBtn.textContent = "Chronicling...";
    feedback.className = "inline-feedback";
    feedback.textContent = "";

    try {
      const res = await fetch("/api/ai/daily-recap", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        feedback.className = "inline-feedback is-error";
        feedback.textContent =
          data.error || `Daily Chronicle failed (HTTP ${res.status}).`;
        return;
      }

      liveAiChronicle = {
        ...(data.chronicle || {}),
        model: data.model || "BYOK",
        preset: data.preset || "",
        latencyMs: data.latencyMs ?? 0,
        activitiesReviewed: data.activitiesReviewed ?? 0,
      };
      if (currentSignedInUser) {
        await Promise.all([
          loadPartyState(currentSignedInUser),
          loadVaultState(currentSignedInUser),
        ]);
      }
    } catch {
      feedback.className = "inline-feedback is-error";
      feedback.textContent =
        "Network error while generating AI Daily Chronicle.";
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = "Generate Daily Recap";
    }
  });

  headRow.append(title, genBtn);
  panel.append(headRow);

  if (!liveAiChronicle) {
    const hint = document.createElement("p");
    hint.className = "vault-key-note";
    hint.textContent =
      "Save your BYOK AI key below (Google AI Studio Gemini, OpenAI, Anthropic, or Ollama) to judge qualitative quests directly or generate a Tavern Chronicler recap from your real activities.";
    panel.append(hint, feedback);
    return panel;
  }

  const subHead = document.createElement("div");
  subHead.className = "grimoire-chapter-head";
  subHead.style.marginBottom = "6px";

  const headline = document.createElement("span");
  headline.className = "grimoire-chapter-name";
  headline.textContent = liveAiChronicle.headline || "Daily Chronicle";

  const modelChip = document.createElement("span");
  modelChip.className = "sync-feed-tag";
  modelChip.textContent = `${liveAiChronicle.model || "BYOK"} · ${liveAiChronicle.activitiesReviewed ?? 0} quest(s)`;

  subHead.append(headline, modelChip);

  const recapP = document.createElement("p");
  recapP.className = "vault-key-note";
  recapP.style.color = "var(--ink-cream)";
  recapP.textContent = liveAiChronicle.recap || "";

  const ul = document.createElement("ul");
  ul.className = "sync-feed-list";
  ul.style.marginTop = "8px";

  const mvpLi = document.createElement("li");
  mvpLi.className = "sync-feed-item";
  const mvpTag = document.createElement("span");
  mvpTag.className = "sync-feed-tag";
  mvpTag.textContent = "[MVP] ";
  const mvpSpan = document.createElement("span");
  mvpSpan.append(mvpTag, liveAiChronicle.mvpHighlight || "");
  mvpLi.append(mvpSpan);

  const nextLi = document.createElement("li");
  nextLi.className = "sync-feed-item";
  const nextTag = document.createElement("span");
  nextTag.className = "sync-feed-tag";
  nextTag.textContent = "[NEXT QUEST] ";
  const nextSpan = document.createElement("span");
  nextSpan.append(nextTag, liveAiChronicle.nextQuestSuggestion || "");
  nextLi.append(nextSpan);

  ul.append(mvpLi, nextLi);
  panel.append(subHead, recapP, ul, feedback);
  return panel;
}

function buildActivePartyView(
  data,
  currentUser,
  questsData,
  challengeData,
  syncRunsData,
  skillBookData,
  driveDocsData,
) {
  const fragment = document.createDocumentFragment();
  const { party, members } = data;

  const headerBar = document.createElement("div");
  headerBar.className = "party-header-bar";

  const leftCol = document.createElement("div");
  const title = document.createElement("h3");
  title.className = "party-header-title";
  title.textContent = party.name;

  const meta = document.createElement("div");
  meta.className = "party-header-meta";
  const codeLabel = document.createElement("span");
  codeLabel.textContent = "Invite Code:";
  const codeChip = document.createElement("span");
  codeChip.className = "invite-code-chip";
  codeChip.textContent = party.inviteCode;
  const countSpan = document.createElement("span");
  countSpan.textContent = `${members.length} / ${party.maxMembers} Adventurers`;
  meta.append(codeLabel, codeChip, countSpan);
  leftCol.append(title, meta);

  const actions = document.createElement("div");
  actions.className = "party-header-actions";

  const syncAllBtn = document.createElement("button");
  syncAllBtn.type = "button";
  syncAllBtn.className = "pixel-btn pixel-btn-primary pixel-btn-sm";
  syncAllBtn.textContent = "Sync All";
  syncAllBtn.addEventListener("click", () =>
    triggerSyncAll(syncAllBtn, "Sync All"),
  );

  const syncNotionBtn = document.createElement("button");
  syncNotionBtn.type = "button";
  syncNotionBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  syncNotionBtn.textContent = "Sync Notion";
  syncNotionBtn.addEventListener("click", () =>
    triggerNotionSync(syncNotionBtn, "Sync Notion"),
  );

  const syncObsidianBtn = document.createElement("button");
  syncObsidianBtn.type = "button";
  syncObsidianBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  syncObsidianBtn.textContent = "Sync Obsidian";
  syncObsidianBtn.addEventListener("click", () =>
    triggerObsidianSync(syncObsidianBtn, "Sync Obsidian"),
  );

  const copyCodeBtn = document.createElement("button");
  copyCodeBtn.type = "button";
  copyCodeBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  copyCodeBtn.textContent = "Copy Code";
  copyCodeBtn.addEventListener("click", () =>
    copyTextWithButtonFeedback(party.inviteCode, copyCodeBtn, "Copy Code"),
  );

  const inviteUrl = `${window.location.origin}/?invite=${encodeURIComponent(party.inviteCode)}`;
  const copyLinkBtn = document.createElement("button");
  copyLinkBtn.type = "button";
  copyLinkBtn.className = "pixel-btn pixel-btn-ghost pixel-btn-sm";
  copyLinkBtn.textContent = "Copy Invite Link";
  copyLinkBtn.addEventListener("click", () =>
    copyTextWithButtonFeedback(inviteUrl, copyLinkBtn, "Copy Invite Link"),
  );

  const editCharBtn = document.createElement("button");
  editCharBtn.type = "button";
  editCharBtn.className = "pixel-btn pixel-btn-ghost pixel-btn-sm";
  editCharBtn.textContent = profileEditorOpen
    ? "Hide Character Settings"
    : "Edit Character";
  editCharBtn.addEventListener("click", () => {
    profileEditorOpen = !profileEditorOpen;
    loadPartyState(currentUser);
  });

  let confirmLeave = false;
  let leaveResetTimer = null;
  const leaveBtn = document.createElement("button");
  leaveBtn.type = "button";
  leaveBtn.className = "pixel-btn pixel-btn-primary pixel-btn-sm";
  leaveBtn.textContent = "Leave Party";
  leaveBtn.addEventListener("click", async () => {
    if (!confirmLeave) {
      confirmLeave = true;
      leaveBtn.textContent = "Confirm Leave?";
      leaveResetTimer = window.setTimeout(() => {
        confirmLeave = false;
        leaveBtn.textContent = "Leave Party";
      }, 3500);
      return;
    }

    if (leaveResetTimer) window.clearTimeout(leaveResetTimer);
    leaveBtn.disabled = true;
    leaveBtn.textContent = "Leaving...";
    try {
      const res = await fetch("/api/party/leave", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        profileEditorOpen = false;
        await loadAuthState();
      }
    } finally {
      leaveBtn.disabled = false;
      leaveBtn.textContent = "Leave Party";
    }
  });

  actions.append(
    syncAllBtn,
    syncNotionBtn,
    syncObsidianBtn,
    copyCodeBtn,
    copyLinkBtn,
    editCharBtn,
    leaveBtn,
  );
  headerBar.append(leftCol, actions);
  fragment.append(headerBar);

  const syncBar = buildSyncStatusBarIfPresent();
  if (syncBar) fragment.append(syncBar);

  if (profileEditorOpen) {
    fragment.append(buildProfileEditorPanel(currentUser));
  }

  fragment.append(buildWeeklyChallengePanel(challengeData));

  const partyGrid = document.createElement("div");
  partyGrid.className = "party-grid";
  members.forEach((member, idx) => {
    partyGrid.append(
      buildMemberCard(member, idx, questsData?.potionStatus || null),
    );
  });
  if (members.length === 1) {
    partyGrid.append(buildWaitingSlotCard(party));
  }
  fragment.append(partyGrid);

  fragment.append(
    buildActionDeck(currentUser, questsData?.potionStatus || null),
  );
  fragment.append(buildGrimoirePanel(skillBookData));
  fragment.append(buildDriveDocsPanel(driveDocsData));
  fragment.append(buildAiChroniclePanel());
  fragment.append(buildLiveFeeds(questsData, challengeData, syncRunsData));

  return fragment;
}

async function loadPartyState(currentUser) {
  if (!partyLiveRoot || !partyDemoRoot) return;

  if (!currentUser) {
    partyLiveRoot.hidden = true;
    partyLiveRoot.replaceChildren();
    partyDemoRoot.hidden = false;
    if (partyHeadingEl) {
      partyHeadingEl.textContent = "Two-Player Party Preview";
    }
    if (partySectionNoteEl) {
      partySectionNoteEl.textContent =
        "Interactive UI preview (sign in with Google to open your live D1 party)";
    }
    return;
  }

  partyDemoRoot.hidden = true;
  partyLiveRoot.hidden = false;
  if (partyHeadingEl) {
    partyHeadingEl.textContent = "Your Party Ledger";
  }
  if (partySectionNoteEl) {
    partySectionNoteEl.textContent =
      "Live Cloudflare D1 character sheets, Notion sync, quests & weekly challenges";
  }

  try {
    const [
      partyRes,
      questsRes,
      challengeRes,
      runsRes,
      skillBookRes,
      driveDocsRes,
    ] = await Promise.all([
      fetch("/api/party", { headers: { Accept: "application/json" }, cache: "no-store" }),
      fetch("/api/quests", { headers: { Accept: "application/json" }, cache: "no-store" }),
      fetch("/api/challenges/active", { headers: { Accept: "application/json" }, cache: "no-store" }),
      fetch("/api/sync/runs", { headers: { Accept: "application/json" }, cache: "no-store" }),
      fetch("/api/skill-book", { headers: { Accept: "application/json" }, cache: "no-store" }),
      fetch("/api/drive-docs", { headers: { Accept: "application/json" }, cache: "no-store" }),
    ]);

    if (!partyRes.ok) {
      throw new Error(`HTTP ${partyRes.status}`);
    }

    const partyData = await partyRes.json();
    const questsData = questsRes.ok ? await questsRes.json() : { activities: [], hpLedger: [], potionStatus: null };
    const challengeData = challengeRes.ok ? await challengeRes.json() : { activeChallenge: null, recentChallenges: [], presets: [] };
    const syncRunsData = runsRes.ok ? await runsRes.json() : { runs: [] };
    const skillBookData = skillBookRes.ok
      ? await skillBookRes.json()
      : { connection: { configured: false, hasOAuthToken: false }, totals: {}, chapters: [], recentNotes: [] };
    const driveDocsData = driveDocsRes.ok
      ? await driveDocsRes.json()
      : { connection: { configured: false, hasOAuthToken: false }, totals: {}, files: [] };

    partyLiveRoot.replaceChildren();

    if (!partyData.party) {
      partyLiveRoot.append(buildPartySetupView(currentUser));
      partyLiveRoot.append(
        buildActionDeck(currentUser, questsData?.potionStatus || null),
      );
      partyLiveRoot.append(buildGrimoirePanel(skillBookData));
      partyLiveRoot.append(buildDriveDocsPanel(driveDocsData));
      partyLiveRoot.append(buildAiChroniclePanel());
      partyLiveRoot.append(buildLiveFeeds(questsData, challengeData, syncRunsData));
    } else {
      clearPendingInvite();
      partyLiveRoot.append(
        buildActivePartyView(
          partyData,
          currentUser,
          questsData,
          challengeData,
          syncRunsData,
          skillBookData,
          driveDocsData,
        ),
      );
    }
  } catch (err) {
    console.error("loadPartyState failed:", err);
    partyLiveRoot.replaceChildren();
    const errCard = document.createElement("div");
    errCard.className = "party-header-bar";
    const detail = err instanceof Error && err.message ? ` (${err.message})` : "";
    errCard.textContent = `Failed to load live party data from Cloudflare D1.${detail}`;
    partyLiveRoot.append(errCard);
  }
}

function createVaultCardShell(titleText, subtitleText, conn) {
  const card = document.createElement("article");
  card.className = "vault-card";

  const head = document.createElement("div");
  head.className = "vault-card-head";

  const titleWrap = document.createElement("div");
  const title = document.createElement("h3");
  title.textContent = titleText;
  const sub = document.createElement("div");
  sub.className = "adventurer-class";
  sub.textContent = subtitleText;
  titleWrap.append(title, sub);

  const badge = document.createElement("span");
  badge.className = `vault-status-badge ${conn.configured ? "is-active" : "is-idle"}`;
  if (conn.configured && conn.keyHint) {
    badge.textContent = `Saved (${conn.keyHint})`;
  } else if (conn.configured) {
    badge.textContent = "Configured";
  } else {
    badge.textContent = "Not Set";
  }

  head.append(titleWrap, badge);
  card.append(head);
  return { card, badge };
}

function createField(id, labelText, opts = {}) {
  const group = document.createElement("div");
  group.className = "field-group";

  const label = document.createElement("label");
  label.className = "field-label";
  label.htmlFor = id;
  label.textContent = labelText;

  let control;
  if (opts.tag === "select") {
    control = document.createElement("select");
    control.className = "pixel-input";
    for (const [val, text] of opts.options || []) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = text;
      control.append(opt);
    }
    if (opts.value !== undefined) control.value = String(opts.value);
  } else {
    control = document.createElement("input");
    control.type = opts.type || "text";
    control.className = "pixel-input";
    if (opts.placeholder) control.placeholder = opts.placeholder;
    if (opts.value !== undefined && opts.value !== null) {
      control.value = String(opts.value);
    }
    if (opts.min !== undefined) control.min = String(opts.min);
    if (opts.max !== undefined) control.max = String(opts.max);
    if (opts.required) control.required = true;
    if (opts.autocomplete) control.autocomplete = opts.autocomplete;
  }
  control.id = id;
  group.append(label, control);
  return { group, control };
}

function attachClearButton(provider, feedbackEl, reloadFn) {
  let armed = false;
  let timer = null;
  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "pixel-btn pixel-btn-ghost pixel-btn-sm";
  clearBtn.textContent = "Clear";
  clearBtn.addEventListener("click", async () => {
    if (!armed) {
      armed = true;
      clearBtn.textContent = "Confirm Clear?";
      timer = window.setTimeout(() => {
        armed = false;
        clearBtn.textContent = "Clear";
      }, 3500);
      return;
    }

    if (timer) window.clearTimeout(timer);
    clearBtn.disabled = true;
    clearBtn.textContent = "Clearing...";
    try {
      const res = await fetch(`/api/connections/${provider}`, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        await reloadFn();
      } else {
        const data = await res.json().catch(() => ({}));
        feedbackEl.className = "inline-feedback is-error";
        feedbackEl.textContent = data.error || "Failed to clear settings.";
      }
    } catch {
      feedbackEl.className = "inline-feedback is-error";
      feedbackEl.textContent = "Network error while clearing.";
    } finally {
      clearBtn.disabled = false;
      clearBtn.textContent = "Clear";
    }
  });
  return clearBtn;
}

function buildAiVaultCard(conn, reloadFn) {
  const { card } = createVaultCardShell(
    "AI Quest Judge",
    "Evaluates qualitative quests & generates Daily Chronicles",
    conn,
  );

  if (conn.lastSyncedAt) {
    const syncMeta = document.createElement("p");
    syncMeta.className = "vault-key-note";
    syncMeta.textContent = `Last tested / used: ${formatUtcClock(conn.lastSyncedAt)}`;
    card.append(syncMeta);
  }
  if (conn.lastError) {
    const errNote = document.createElement("p");
    errNote.className = "vault-error-note";
    errNote.textContent = `Last error: ${conn.lastError}`;
    card.append(errNote);
  }

  const form = document.createElement("form");
  const presetOptions = Object.entries(AI_PRESET_DEFAULTS).map(([k, v]) => [
    k,
    v.label,
  ]);
  const presetField = createField("vault-ai-preset", "Provider Preset", {
    tag: "select",
    options: presetOptions,
    value: conn.config.preset || "google_ai_studio",
  });
  const modelField = createField("vault-ai-model", "Model ID", {
    value: conn.config.model || "gemini-3.5-flash-lite",
    placeholder: "gemini-3.5-flash-lite",
    required: true,
  });
  const baseUrlField = createField(
    "vault-ai-baseurl",
    "Custom Base URL (Optional)",
    {
      type: "url",
      value: conn.config.baseUrl || "",
      placeholder: "https://openrouter.ai/api/v1",
    },
  );
  const keyField = createField("vault-ai-key", "API Key (Write-Only)", {
    type: "password",
    autocomplete: "off",
    placeholder: conn.hasSecret
      ? `Saved (${conn.keyHint}) — leave blank to keep`
      : "Paste Google AI Studio / provider API key",
  });

  presetField.control.addEventListener("change", () => {
    const presetInfo = AI_PRESET_DEFAULTS[presetField.control.value];
    if (presetInfo) {
      modelField.control.value = presetInfo.model;
      baseUrlField.control.value = presetInfo.baseUrl;
    }
  });

  const feedback = document.createElement("p");
  feedback.className = "inline-feedback";

  const actions = document.createElement("div");
  actions.className = "vault-actions";
  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  saveBtn.textContent = "Save AI Key";
  actions.append(saveBtn);

  if (conn.configured) {
    const testBtn = document.createElement("button");
    testBtn.type = "button";
    testBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
    testBtn.textContent = "Test AI Judge";
    testBtn.addEventListener("click", async () => {
      testBtn.disabled = true;
      testBtn.textContent = "Testing...";
      feedback.className = "inline-feedback";
      feedback.textContent = "";

      try {
        const res = await fetch("/api/ai/test", {
          method: "POST",
          headers: { Accept: "application/json" },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          feedback.className = "inline-feedback is-error";
          feedback.textContent =
            data.error || `AI Judge test failed (HTTP ${res.status}).`;
          return;
        }
        const sv = data.sampleVerdict || {};
        feedback.className = "inline-feedback is-ok";
        feedback.textContent = `Connected (${data.model} in ${data.latencyMs ?? 0}ms) · Sample: ${sv.difficulty || "medium"} ${sv.primaryStat || "INT"} — ${sv.reasoning || "Ready"}`;
      } catch {
        feedback.className = "inline-feedback is-error";
        feedback.textContent = "Network error while testing AI Quest Judge.";
      } finally {
        testBtn.disabled = false;
        testBtn.textContent = "Test AI Judge";
      }
    });
    actions.append(testBtn);
    actions.append(attachClearButton("ai_provider", feedback, reloadFn));
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    feedback.className = "inline-feedback";
    feedback.textContent = "";

    try {
      const res = await fetch("/api/connections/ai_provider", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          preset: presetField.control.value,
          model: modelField.control.value.trim(),
          baseUrl: baseUrlField.control.value.trim(),
          apiKey: keyField.control.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        feedback.className = "inline-feedback is-error";
        feedback.textContent = data.error || "Could not save AI settings.";
        return;
      }
      await reloadFn("AI Quest Judge saved safely.");
    } catch {
      feedback.className = "inline-feedback is-error";
      feedback.textContent = "Network error while saving AI settings.";
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save AI Key";
    }
  });

  form.append(
    presetField.group,
    modelField.group,
    baseUrlField.group,
    keyField.group,
    actions,
    feedback,
  );
  card.append(form);
  return card;
}

function buildNotionVaultCard(conn, reloadFn) {
  const { card } = createVaultCardShell(
    "Notion Quest Board",
    "Actionable quests, dailies & Hardcore HP checks",
    conn,
  );

  if (conn.lastSyncedAt) {
    const syncNote = document.createElement("p");
    syncNote.className = "vault-key-note";
    syncNote.textContent = `Last synced: ${formatUtcClock(conn.lastSyncedAt)}`;
    card.append(syncNote);
  }

  if (conn.lastError) {
    const errNote = document.createElement("p");
    errNote.className = "vault-error-note";
    errNote.textContent = `Last error: ${conn.lastError}`;
    card.append(errNote);
  }

  const form = document.createElement("form");
  const dbField = createField("vault-notion-db", "Database URL or ID", {
    value: conn.config.databaseId || "",
    placeholder: "Paste Notion database URL or 32-char UUID",
    required: true,
  });
  const dsField = createField(
    "vault-notion-ds",
    "Data Source ID (Optional · Notion 2025-09-03+)",
    {
      value: conn.config.dataSourceId || "",
      placeholder: "Auto-discovered on sync if blank",
    },
  );
  const keyField = createField(
    "vault-notion-secret",
    "Integration Secret (Write-Only)",
    {
      type: "password",
      autocomplete: "off",
      placeholder: conn.hasSecret
        ? `Saved (${conn.keyHint}) — leave blank to keep`
        : "ntn_... or secret_...",
    },
  );

  const feedback = document.createElement("p");
  feedback.className = "inline-feedback";

  const actions = document.createElement("div");
  actions.className = "vault-actions";
  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  saveBtn.textContent = "Save Notion";
  actions.append(saveBtn);

  if (conn.configured) {
    const syncNowBtn = document.createElement("button");
    syncNowBtn.type = "button";
    syncNowBtn.className = "pixel-btn pixel-btn-primary pixel-btn-sm";
    syncNowBtn.textContent = "Sync Now";
    syncNowBtn.addEventListener("click", () => {
      triggerNotionSync(syncNowBtn, "Sync Now", (msg, isErr) => {
        feedback.className = `inline-feedback ${isErr ? "is-error" : "is-ok"}`;
        feedback.textContent = msg;
      });
    });
    actions.append(syncNowBtn, attachClearButton("notion", feedback, reloadFn));
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    feedback.className = "inline-feedback";
    feedback.textContent = "";

    try {
      const res = await fetch("/api/connections/notion", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          databaseId: dbField.control.value.trim(),
          dataSourceId: dsField.control.value.trim(),
          apiKey: keyField.control.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        feedback.className = "inline-feedback is-error";
        feedback.textContent = data.error || "Could not save Notion settings.";
        return;
      }
      await reloadFn("Notion Quest Board saved.");
    } catch {
      feedback.className = "inline-feedback is-error";
      feedback.textContent = "Network error while saving Notion settings.";
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Notion";
    }
  });

  form.append(dbField.group, dsField.group, keyField.group, actions, feedback);
  card.append(form);
  return card;
}

function buildDriveVaultCard(conn, reloadFn) {
  const { card } = createVaultCardShell(
    "Obsidian & Google Drive",
    "Zettelkasten Skill Book & study folders",
    conn,
  );

  const oauthNote = document.createElement("p");
  oauthNote.className = "vault-key-note";
  oauthNote.textContent = conn.hasSecret
    ? `Google Drive OAuth token encrypted for ${conn.config.email || "your Google account"}.`
    : "Sign in (or re-sign in) with Google to authorize read-only Google Drive access.";
  card.append(oauthNote);

  if (conn.lastSyncedAt) {
    const syncMeta = document.createElement("p");
    syncMeta.className = "vault-key-note";
    syncMeta.textContent = `Last synced: ${formatUtcClock(conn.lastSyncedAt)}`;
    card.append(syncMeta);
  }
  if (conn.lastError) {
    const errNote = document.createElement("p");
    errNote.className = "vault-error-note";
    errNote.textContent = `Last error: ${conn.lastError}`;
    card.append(errNote);
  }

  const form = document.createElement("form");
  const obsidianField = createField(
    "vault-drive-obsidian",
    "Obsidian Vault Folder URL or ID",
    {
      value: conn.config.obsidianFolderId || "",
      placeholder: "https://drive.google.com/drive/folders/...",
    },
  );
  const docsField = createField(
    "vault-drive-docs",
    "Google Docs / Sheets Folder URL or ID (Optional)",
    {
      value: conn.config.docsFolderId || "",
      placeholder: "Paste folder URL or ID",
    },
  );

  const feedback = document.createElement("p");
  feedback.className = "inline-feedback";

  const actions = document.createElement("div");
  actions.className = "vault-actions";
  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  saveBtn.textContent = "Save Folders";
  actions.append(saveBtn);

  if (conn.hasSecret && conn.config?.obsidianFolderId) {
    const syncNowBtn = document.createElement("button");
    syncNowBtn.type = "button";
    syncNowBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
    syncNowBtn.textContent = "Sync Obsidian";
    syncNowBtn.addEventListener("click", () =>
      triggerObsidianSync(syncNowBtn, "Sync Obsidian", (msg, isErr) => {
        feedback.className = isErr
          ? "inline-feedback is-error"
          : "inline-feedback";
        feedback.textContent = msg;
      }),
    );
    actions.append(syncNowBtn);
  }

  if (conn.hasSecret && conn.config?.docsFolderId) {
    const syncDocsBtn = document.createElement("button");
    syncDocsBtn.type = "button";
    syncDocsBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
    syncDocsBtn.textContent = "Sync Docs/Sheets";
    syncDocsBtn.addEventListener("click", () =>
      triggerDriveDocsSync(syncDocsBtn, "Sync Docs/Sheets", (msg, isErr) => {
        feedback.className = isErr
          ? "inline-feedback is-error"
          : "inline-feedback";
        feedback.textContent = msg;
      }),
    );
    actions.append(syncDocsBtn);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    feedback.className = "inline-feedback";
    feedback.textContent = "";

    try {
      const res = await fetch("/api/connections/google_drive", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          obsidianFolderId: obsidianField.control.value.trim(),
          docsFolderId: docsField.control.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        feedback.className = "inline-feedback is-error";
        feedback.textContent = data.error || "Could not save Drive folders.";
        return;
      }
      await reloadFn("Google Drive folder IDs saved.");
    } catch {
      feedback.className = "inline-feedback is-error";
      feedback.textContent = "Network error while saving Drive folders.";
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Folders";
    }
  });

  form.append(obsidianField.group, docsField.group, actions, feedback);
  card.append(form);
  return card;
}

function buildHevyVaultCard(conn, reloadFn) {
  const { card } = createVaultCardShell(
    "Hevy Weightlifting",
    "STR & END workouts (Hevy Pro API or Free Hevy/Strong CSV)",
    conn,
  );

  if (conn.lastSyncedAt) {
    const syncMeta = document.createElement("p");
    syncMeta.className = "vault-key-note";
    syncMeta.textContent = `Last synced: ${formatUtcClock(conn.lastSyncedAt)}`;
    card.append(syncMeta);
  }
  if (conn.lastError) {
    const errNote = document.createElement("p");
    errNote.className = "vault-error-note";
    errNote.textContent = `Last error: ${conn.lastError}`;
    card.append(errNote);
  }

  const form = document.createElement("form");
  const unitField = createField("vault-hevy-unit", "Weight Unit", {
    tag: "select",
    options: [
      ["kg", "Kilograms (kg)"],
      ["lb", "Pounds (lb)"],
    ],
    value: conn.config.weightUnit || "kg",
  });
  const keyField = createField("vault-hevy-key", "Hevy API Key (Write-Only)", {
    type: "password",
    autocomplete: "off",
    placeholder: conn.hasSecret
      ? `Saved (${conn.keyHint}) — leave blank to keep`
      : "Paste Hevy developer API key",
  });

  const feedback = document.createElement("p");
  feedback.className = "inline-feedback";

  const actions = document.createElement("div");
  actions.className = "vault-actions";
  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  saveBtn.textContent = "Save Hevy";
  actions.append(saveBtn);

  if (conn.hasSecret) {
    const syncBtn = document.createElement("button");
    syncBtn.type = "button";
    syncBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
    syncBtn.textContent = "Sync Hevy";
    syncBtn.addEventListener("click", () =>
      triggerHevySync(syncBtn, "Sync Hevy", (msg, isErr) => {
        feedback.className = isErr
          ? "inline-feedback is-error"
          : "inline-feedback is-ok";
        feedback.textContent = msg;
      }),
    );
    actions.append(syncBtn);
  }

  if (conn.configured) {
    actions.append(attachClearButton("hevy", feedback, reloadFn));
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    feedback.className = "inline-feedback";
    feedback.textContent = "";

    try {
      const res = await fetch("/api/connections/hevy", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          weightUnit: unitField.control.value,
          apiKey: keyField.control.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        feedback.className = "inline-feedback is-error";
        feedback.textContent = data.error || "Could not save Hevy settings.";
        return;
      }
      await reloadFn("Hevy API key saved.");
    } catch {
      feedback.className = "inline-feedback is-error";
      feedback.textContent = "Network error while saving Hevy settings.";
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Hevy";
    }
  });

  form.append(unitField.group, keyField.group, actions, feedback);
  card.append(form);

  const csvBox = document.createElement("div");
  csvBox.style.marginTop = "14px";
  csvBox.style.paddingTop = "12px";
  csvBox.style.borderTop = "1px solid var(--border-timber)";

  const csvLabel = document.createElement("label");
  csvLabel.className = "field-label";
  csvLabel.htmlFor = "vault-hevy-csv-input";
  csvLabel.textContent = "Free Tier: Import Hevy / Strong CSV";

  const csvInput = document.createElement("input");
  csvInput.id = "vault-hevy-csv-input";
  csvInput.type = "file";
  csvInput.accept = ".csv,text/csv";
  csvInput.className = "field-input";
  csvInput.style.marginTop = "6px";

  const csvActions = document.createElement("div");
  csvActions.className = "vault-actions";
  csvActions.style.marginTop = "8px";

  const importCsvBtn = document.createElement("button");
  importCsvBtn.type = "button";
  importCsvBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  importCsvBtn.textContent = "Import CSV";
  csvActions.append(importCsvBtn);

  const csvFeedback = document.createElement("p");
  csvFeedback.className = "inline-feedback";

  importCsvBtn.addEventListener("click", async () => {
    const file = csvInput.files?.[0];
    if (!file) {
      csvFeedback.className = "inline-feedback is-error";
      csvFeedback.textContent = "Choose a Hevy or Strong CSV export file first.";
      return;
    }

    importCsvBtn.disabled = true;
    importCsvBtn.textContent = "Importing CSV...";
    csvFeedback.className = "inline-feedback";
    csvFeedback.textContent = "";

    try {
      const csvText = await file.text();
      const res = await fetch("/api/import/hevy-csv", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          csvText,
          weightUnit: unitField.control.value,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const msg = data.error || `CSV import failed (HTTP ${res.status}).`;
        csvFeedback.className = "inline-feedback is-error";
        csvFeedback.textContent = msg;
        liveSyncNotice = msg;
        liveSyncNoticeIsError = true;
        return;
      }

      const s = data.summary || {};
      const msg =
        s.workoutsIngested > 0
          ? `Imported ${s.workoutsIngested} workout(s) (${s.totalSets ?? 0} sets) · +${s.totalXpAwarded} XP · +${s.totalGoldAwarded} Gold${s.totalHpRecovered > 0 ? ` · +${s.totalHpRecovered} HP` : ""}`
          : `CSV scanned (${s.workoutsScanned ?? 0} workouts, all already synced or too old).`;

      csvFeedback.className = "inline-feedback is-ok";
      csvFeedback.textContent = msg;
      liveSyncNotice = msg;
      liveSyncNoticeIsError = false;
      csvInput.value = "";
      await refreshLiveGameplay();
    } catch {
      csvFeedback.className = "inline-feedback is-error";
      csvFeedback.textContent = "Network error while importing Hevy CSV.";
    } finally {
      importCsvBtn.disabled = false;
      importCsvBtn.textContent = "Import CSV";
    }
  });

  csvBox.append(csvLabel, csvInput, csvActions, csvFeedback);
  card.append(csvBox);
  return card;
}

function buildHealthWebhookVaultCard(conn, webhookEndpoint, reloadFn) {
  const { card, badge } = createVaultCardShell(
    "Mobile Health Webhook",
    "Apple Health (iOS) / Health Connect (Android) VIT & recovery bridge",
    conn,
  );

  if (conn.lastSyncedAt) {
    const syncMeta = document.createElement("p");
    syncMeta.className = "vault-key-note";
    syncMeta.textContent = `Last webhook / check-in: ${formatUtcClock(conn.lastSyncedAt)}`;
    card.append(syncMeta);
  }
  if (conn.lastError) {
    const errNote = document.createElement("p");
    errNote.className = "vault-error-note";
    errNote.textContent = `Last error: ${conn.lastError}`;
    card.append(errNote);
  }

  const endpointBox = document.createElement("div");
  endpointBox.className = "vault-endpoint-box";
  const epLabel = document.createElement("span");
  epLabel.className = "field-label";
  epLabel.style.color = "var(--ink-ash)";
  epLabel.textContent = "Webhook POST Endpoint";
  const epLine = document.createElement("div");
  epLine.className = "vault-mono-line";
  epLine.textContent = webhookEndpoint;
  const payloadHint = document.createElement("div");
  payloadHint.className = "vault-mono-line";
  payloadHint.style.marginTop = "6px";
  payloadHint.textContent =
    'POST JSON: { "calories": 2400, "protein_g": 165, "steps": 9000, "sleep_hours": 7.5 }';
  const copyEpBtn = document.createElement("button");
  copyEpBtn.type = "button";
  copyEpBtn.className = "pixel-btn pixel-btn-ghost pixel-btn-sm";
  copyEpBtn.textContent = "Copy Endpoint";
  copyEpBtn.addEventListener("click", () =>
    copyTextWithButtonFeedback(webhookEndpoint, copyEpBtn, "Copy Endpoint"),
  );
  endpointBox.append(epLabel, epLine, payloadHint, copyEpBtn);
  card.append(endpointBox);

  const revealSlot = document.createElement("div");
  card.append(revealSlot);

  const form = document.createElement("form");
  const kcalField = createField(
    "vault-health-kcal",
    "Daily Calorie Target (Optional)",
    {
      type: "number",
      min: 800,
      max: 10000,
      value: conn.config.calorieTarget ?? "",
      placeholder: "e.g. 2400",
    },
  );
  const proteinField = createField(
    "vault-health-protein",
    "Daily Protein Target g (Optional)",
    {
      type: "number",
      min: 20,
      max: 500,
      value: conn.config.proteinTargetG ?? "",
      placeholder: "e.g. 165",
    },
  );

  const feedback = document.createElement("p");
  feedback.className = "inline-feedback";

  const actions = document.createElement("div");
  actions.className = "vault-actions";
  const saveTargetsBtn = document.createElement("button");
  saveTargetsBtn.type = "submit";
  saveTargetsBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  saveTargetsBtn.textContent = "Save Targets";

  const rotateBtn = document.createElement("button");
  rotateBtn.type = "button";
  rotateBtn.className = "pixel-btn pixel-btn-primary pixel-btn-sm";
  rotateBtn.textContent = conn.hasSecret
    ? "Rotate Bearer Token"
    : "Generate Bearer Token";

  actions.append(saveTargetsBtn, rotateBtn);
  if (conn.configured) {
    actions.append(attachClearButton("health_webhook", feedback, reloadFn));
  }

  rotateBtn.addEventListener("click", async () => {
    rotateBtn.disabled = true;
    rotateBtn.textContent = "Generating...";
    feedback.className = "inline-feedback";
    feedback.textContent = "";

    try {
      const res = await fetch("/api/connections/health_webhook/rotate", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        feedback.className = "inline-feedback is-error";
        feedback.textContent =
          data.error || "Could not generate bearer token.";
        return;
      }

      revealSlot.replaceChildren();
      const box = document.createElement("div");
      box.className = "vault-secret-reveal";
      const rLabel = document.createElement("span");
      rLabel.className = "field-label";
      rLabel.style.color = "var(--gold-bright)";
      rLabel.textContent = "New Bearer Token (Shown Once — Copy Now)";
      const rLine = document.createElement("div");
      rLine.className = "vault-mono-line";
      rLine.textContent = data.bearerToken;
      const rCopy = document.createElement("button");
      rCopy.type = "button";
      rCopy.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
      rCopy.textContent = "Copy Token";
      rCopy.addEventListener("click", () =>
        copyTextWithButtonFeedback(data.bearerToken, rCopy, "Copy Token"),
      );
      box.append(rLabel, rLine, rCopy);
      revealSlot.append(box);

      badge.className = "vault-status-badge is-active";
      badge.textContent = data.connection?.keyHint
        ? `Saved (${data.connection.keyHint})`
        : "Configured";
      conn.hasSecret = true;
      conn.configured = true;

      feedback.className = "inline-feedback is-ok";
      feedback.textContent = `Token active (${data.connection?.keyHint || ""}). Paste this as Authorization: Bearer <token> in your mobile shortcut.`;
    } catch {
      feedback.className = "inline-feedback is-error";
      feedback.textContent = "Network error while generating token.";
    } finally {
      rotateBtn.disabled = false;
      rotateBtn.textContent = conn.hasSecret
        ? "Rotate Bearer Token"
        : "Generate Bearer Token";
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    saveTargetsBtn.disabled = true;
    saveTargetsBtn.textContent = "Saving...";
    feedback.className = "inline-feedback";
    feedback.textContent = "";

    try {
      const res = await fetch("/api/connections/health_webhook", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          calorieTarget: kcalField.control.value.trim(),
          proteinTargetG: proteinField.control.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        feedback.className = "inline-feedback is-error";
        feedback.textContent = data.error || "Could not save targets.";
        return;
      }
      await reloadFn("Nutrition targets saved.");
    } catch {
      feedback.className = "inline-feedback is-error";
      feedback.textContent = "Network error while saving targets.";
    } finally {
      saveTargetsBtn.disabled = false;
      saveTargetsBtn.textContent = "Save Targets";
    }
  });

  form.append(kcalField.group, proteinField.group, actions, feedback);
  card.append(form);

  const quickBox = document.createElement("form");
  quickBox.style.marginTop = "14px";
  quickBox.style.paddingTop = "12px";
  quickBox.style.borderTop = "1px solid var(--border-timber)";

  const quickTitle = document.createElement("div");
  quickTitle.className = "field-label";
  quickTitle.style.marginBottom = "8px";
  quickTitle.textContent = "Quick Daily Health & Nutrition Log";

  const calIn = createField("vault-log-cal", "Calories (kcal)", {
    type: "number",
    min: 0,
    max: 15000,
    placeholder: "2400",
  });
  const protIn = createField("vault-log-prot", "Protein (g)", {
    type: "number",
    min: 0,
    max: 600,
    placeholder: "165",
  });
  const stepsIn = createField("vault-log-steps", "Steps", {
    type: "number",
    min: 0,
    max: 150000,
    placeholder: "9000",
  });
  const sleepIn = createField("vault-log-sleep", "Sleep (hrs)", {
    type: "number",
    min: 0,
    max: 24,
    step: "0.5",
    placeholder: "7.5",
  });

  const quickActions = document.createElement("div");
  quickActions.className = "vault-actions";
  const logBtn = document.createElement("button");
  logBtn.type = "submit";
  logBtn.className = "pixel-btn pixel-btn-secondary pixel-btn-sm";
  logBtn.textContent = "Log Daily Health";
  quickActions.append(logBtn);

  const quickFeedback = document.createElement("p");
  quickFeedback.className = "inline-feedback";

  quickBox.addEventListener("submit", async (e) => {
    e.preventDefault();
    logBtn.disabled = true;
    logBtn.textContent = "Logging...";
    quickFeedback.className = "inline-feedback";
    quickFeedback.textContent = "";

    try {
      const res = await fetch("/api/health/log", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          calories: calIn.control.value ? Number(calIn.control.value) : 0,
          protein_g: protIn.control.value ? Number(protIn.control.value) : 0,
          steps: stepsIn.control.value ? Number(stepsIn.control.value) : 0,
          sleep_hours: sleepIn.control.value ? Number(sleepIn.control.value) : 0,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const msg = data.error || `Daily health log failed (HTTP ${res.status}).`;
        quickFeedback.className = "inline-feedback is-error";
        quickFeedback.textContent = msg;
        liveSyncNotice = msg;
        liveSyncNoticeIsError = true;
        return;
      }

      const s = data.summary || {};
      const msg = s.idempotent
        ? `Health check-in already up to date for ${s.occurredOn} (${s.totalDayXp} XP).`
        : `Health check-in ${s.upgraded ? "upgraded" : "logged"} (${s.occurredOn}) · +${s.xpDelta} XP · +${s.goldDelta} Gold${s.hpRecovered > 0 ? ` · +${s.hpRecovered} HP` : ""}`;

      quickFeedback.className = "inline-feedback is-ok";
      quickFeedback.textContent = msg;
      liveSyncNotice = msg;
      liveSyncNoticeIsError = false;
      await refreshLiveGameplay();
    } catch {
      quickFeedback.className = "inline-feedback is-error";
      quickFeedback.textContent = "Network error while logging daily health.";
    } finally {
      logBtn.disabled = false;
      logBtn.textContent = "Log Daily Health";
    }
  });

  quickBox.append(
    quickTitle,
    calIn.group,
    protIn.group,
    stepsIn.group,
    sleepIn.group,
    quickActions,
    quickFeedback,
  );
  card.append(quickBox);
  return card;
}

async function loadVaultState(currentUser, bannerNotice = "") {
  if (!byokVaultSection || !vaultGrid) return;

  if (!currentUser) {
    byokVaultSection.hidden = true;
    if (navVaultLink) navVaultLink.hidden = true;
    vaultGrid.replaceChildren();
    return;
  }

  byokVaultSection.hidden = false;
  if (navVaultLink) navVaultLink.hidden = false;

  try {
    const res = await fetch("/api/connections", {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const conns = data.connections || {};
    const reloadFn = (msg) => loadVaultState(currentUser, msg || "");

    vaultGrid.replaceChildren();
    if (!data.encryptionConfigured) {
      const warn = document.createElement("div");
      warn.className = "party-header-bar";
      warn.style.gridColumn = "1 / -1";
      warn.style.marginBottom = "0";
      warn.textContent =
        "APP_ENCRYPTION_KEY is missing on Cloudflare Secrets. Add it in Cloudflare Settings before saving API keys.";
      vaultGrid.append(warn);
    } else if (bannerNotice) {
      const okBar = document.createElement("div");
      okBar.className = "account-banner is-signed-in";
      okBar.style.gridColumn = "1 / -1";
      okBar.style.marginBottom = "0";
      okBar.textContent = bannerNotice;
      vaultGrid.append(okBar);
    }

    vaultGrid.append(
      buildAiVaultCard(conns.ai_provider, reloadFn),
      buildNotionVaultCard(conns.notion, reloadFn),
      buildDriveVaultCard(conns.google_drive, reloadFn),
      buildHevyVaultCard(conns.hevy, reloadFn),
      buildHealthWebhookVaultCard(
        conns.health_webhook,
        data.webhookEndpoint || `${window.location.origin}/api/webhooks/health`,
        reloadFn,
      ),
    );
  } catch {
    vaultGrid.replaceChildren();
    const errCard = document.createElement("div");
    errCard.className = "party-header-bar";
    errCard.style.gridColumn = "1 / -1";
    errCard.style.marginBottom = "0";
    errCard.textContent = "Failed to load BYOK Key Vault settings.";
    vaultGrid.append(errCard);
  }
}

function renderAuthNavUser(user) {
  if (!authNavSlot) return;
  authNavSlot.replaceChildren();

  const pill = document.createElement("div");
  pill.className = "auth-user-pill";

  if (
    typeof user.avatarUrl === "string" &&
    user.avatarUrl.startsWith("https://")
  ) {
    const avatar = document.createElement("img");
    avatar.src = user.avatarUrl;
    avatar.alt = "";
    avatar.className = "auth-avatar";
    avatar.referrerPolicy = "no-referrer";
    pill.append(avatar);
  }

  const nameSpan = document.createElement("span");
  nameSpan.className = "auth-user-name";
  nameSpan.textContent = `${user.displayName} · LVL ${user.level}`;
  pill.append(nameSpan);

  const signOutBtn = document.createElement("button");
  signOutBtn.type = "button";
  signOutBtn.className = "pixel-btn pixel-btn-sm pixel-btn-ghost";
  signOutBtn.textContent = "Sign Out";
  signOutBtn.addEventListener("click", () => handleSignOut(signOutBtn));

  authNavSlot.append(pill, signOutBtn);
}

async function refreshLiveGameplay() {
  try {
    const response = await fetch("/api/auth/me", {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    if (data.authenticated && data.user) {
      currentSignedInUser = data.user;
      renderAuthNavUser(data.user);
      renderSignedInBanner(data.user);
      await loadPartyState(data.user);
      return;
    }
  } catch {
    if (currentSignedInUser) {
      await loadPartyState(currentSignedInUser);
      return;
    }
  }
  await loadAuthState();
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
    profileEditorOpen = false;
    currentSignedInUser = null;
    liveQuestNotice = "";
    liveHpNotice = "";
    liveHpNoticeIsError = false;
    liveChallengeNotice = "";
    liveChallengeNoticeIsError = false;
    liveSyncNotice = "";
    liveSyncNoticeIsError = false;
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
      currentSignedInUser = data.user;
      renderAuthNavUser(data.user);
      renderSignedInBanner(data.user);
      await loadPartyState(data.user);
      await loadVaultState(data.user);
      return;
    }

    currentSignedInUser = null;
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

    await loadPartyState(null);
    await loadVaultState(null);
  } catch {
    authNavSlot.replaceChildren();
    const errTag = document.createElement("span");
    errTag.className = "auth-pending-tag";
    errTag.textContent = "Auth Unavailable";
    authNavSlot.append(errTag);
    await loadPartyState(null);
    await loadVaultState(null);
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
    statusBadge.textContent = `ONLINE (v${data.version ?? "0.3.2"})`;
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

captureInviteAndErrorsFromUrl();
loadAuthState();
pingWorkerStatus();
