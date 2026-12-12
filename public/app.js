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

const AI_PRESET_DEFAULTS = {
  google_ai_studio: { label: "Google AI Studio (Gemini)", model: "gemini-2.5-flash", baseUrl: "" },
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

  toggleRow.append(introWrap, editProfileBtn);
  fragment.append(toggleRow);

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

function buildMemberCard(member, slotIndex) {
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

function buildActivePartyView(data, currentUser) {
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

  actions.append(copyCodeBtn, copyLinkBtn, editCharBtn, leaveBtn);
  headerBar.append(leftCol, actions);
  fragment.append(headerBar);

  if (profileEditorOpen) {
    fragment.append(buildProfileEditorPanel(currentUser));
  }

  const partyGrid = document.createElement("div");
  partyGrid.className = "party-grid";
  members.forEach((member, idx) => {
    partyGrid.append(buildMemberCard(member, idx));
  });
  if (members.length === 1) {
    partyGrid.append(buildWaitingSlotCard(party));
  }
  fragment.append(partyGrid);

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
      "Live Cloudflare D1 character sheets · Quests, HP & BYOK connectors ship in v0.1.5–v0.3";
  }

  try {
    const res = await fetch("/api/party", {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    partyLiveRoot.replaceChildren();

    if (!data.party) {
      partyLiveRoot.append(buildPartySetupView(currentUser));
    } else {
      clearPendingInvite();
      partyLiveRoot.append(buildActivePartyView(data, currentUser));
    }
  } catch {
    partyLiveRoot.replaceChildren();
    const errCard = document.createElement("div");
    errCard.className = "party-header-bar";
    errCard.textContent = "Failed to load live party data from Cloudflare D1.";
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
    "Evaluates Notion quests, Obsidian notes & Docs",
    conn,
  );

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
    value: conn.config.model || "gemini-2.5-flash",
    placeholder: "gemini-2.5-flash",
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
    actions.append(attachClearButton("notion", feedback, reloadFn));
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
    "STR & END strength workouts (requires Hevy Pro API key)",
    conn,
  );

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
  return card;
}

function buildHealthWebhookVaultCard(conn, webhookEndpoint, reloadFn) {
  const { card, badge } = createVaultCardShell(
    "Mobile Health Webhook",
    "Apple Health (iOS) / Health Connect (Android) VIT & recovery bridge",
    conn,
  );

  const endpointBox = document.createElement("div");
  endpointBox.className = "vault-endpoint-box";
  const epLabel = document.createElement("span");
  epLabel.className = "field-label";
  epLabel.style.color = "var(--ink-ash)";
  epLabel.textContent = "Webhook POST Endpoint";
  const epLine = document.createElement("div");
  epLine.className = "vault-mono-line";
  epLine.textContent = webhookEndpoint;
  const copyEpBtn = document.createElement("button");
  copyEpBtn.type = "button";
  copyEpBtn.className = "pixel-btn pixel-btn-ghost pixel-btn-sm";
  copyEpBtn.textContent = "Copy Endpoint";
  copyEpBtn.addEventListener("click", () =>
    copyTextWithButtonFeedback(webhookEndpoint, copyEpBtn, "Copy Endpoint"),
  );
  endpointBox.append(epLabel, epLine, copyEpBtn);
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
      await loadPartyState(data.user);
      await loadVaultState(data.user);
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
    statusBadge.textContent = `ONLINE (v${data.version ?? "0.1.5"})`;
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
