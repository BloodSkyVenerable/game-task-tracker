import { AuthEnv, getAuthenticatedUser } from "./auth";
import { ensureDatabaseSchema } from "./db";
import { xpNeededForLevel } from "./rpg";

export { xpNeededForLevel };

export const MAX_PARTY_MEMBERS = 4;

const INVITE_WORDS = [
  "IRON",
  "RUNE",
  "CAMP",
  "OATH",
  "DAWN",
  "FORGE",
  "VALE",
  "CREST",
  "GRIT",
  "WARD",
];

const INVITE_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export interface PartyInfo {
  id: string;
  name: string;
  inviteCode: string;
  createdByUserId: string;
  createdAt: string;
  maxMembers: number;
}

export interface PartyMember {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  classTitle: string;
  timezone: string;
  level: number;
  xp: number;
  xpForNextLevel: number;
  gold: number;
  hp: number;
  maxHp: number;
  streakDays: number;
  lastPotionAt: string | null;
  stats: {
    str: number;
    end: number;
    vit: number;
    int: number;
    wis: number;
    dis: number;
  };
  isCurrentUser: boolean;
  isLeader: boolean;
  createdAt: string;
}

export interface PartyPayload {
  party: PartyInfo;
  members: PartyMember[];
  currentUserId: string;
}

interface PartyRow {
  id: string;
  name: string;
  invite_code: string;
  created_by_user_id: string;
  created_at: string;
}

interface PartyMemberRow {
  id: string;
  display_name: string;
  avatar_url: string | null;
  class_title: string;
  timezone: string;
  level: number;
  xp: number;
  gold: number;
  hp: number;
  max_hp: number;
  streak_days: number;
  last_potion_at: string | null;
  stat_str: number;
  stat_end: number;
  stat_vit: number;
  stat_int: number;
  stat_wis: number;
  stat_dis: number;
  created_at: string;
}

export function generateInviteCode(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  const word = INVITE_WORDS[bytes[0] % INVITE_WORDS.length];
  let suffix = "";
  for (let i = 1; i < 5; i += 1) {
    suffix += INVITE_CHARS[bytes[i] % INVITE_CHARS.length];
  }
  return `${word}-${suffix}`;
}

function normalizeInviteCode(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, "");
}

function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function readJsonBody<T>(request: Request): Promise<T | null> {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return null;
    }
    return body as T;
  } catch {
    return null;
  }
}

async function loadPartyPayload(
  db: D1Database,
  partyId: string,
  currentUserId: string,
): Promise<PartyPayload | null> {
  const partyRow = await db
    .prepare(
      "SELECT id, name, invite_code, created_by_user_id, created_at FROM parties WHERE id = ?",
    )
    .bind(partyId)
    .first<PartyRow>();

  if (!partyRow) {
    return null;
  }

  const membersResult = await db
    .prepare(
      `SELECT
        id, display_name, avatar_url, class_title, timezone,
        level, xp, gold, hp, max_hp, streak_days, last_potion_at,
        stat_str, stat_end, stat_vit, stat_int, stat_wis, stat_dis,
        created_at
      FROM users
      WHERE party_id = ?
      ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, created_at ASC`,
    )
    .bind(partyId, partyRow.created_by_user_id)
    .all<PartyMemberRow>();

  const members: PartyMember[] = (membersResult.results ?? []).map((row) => ({
    id: row.id,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    classTitle: row.class_title,
    timezone: row.timezone,
    level: row.level,
    xp: row.xp,
    xpForNextLevel: xpNeededForLevel(row.level),
    gold: row.gold,
    hp: row.hp,
    maxHp: row.max_hp,
    streakDays: row.streak_days,
    lastPotionAt: row.last_potion_at ?? null,
    stats: {
      str: row.stat_str,
      end: row.stat_end,
      vit: row.stat_vit,
      int: row.stat_int,
      wis: row.stat_wis,
      dis: row.stat_dis,
    },
    isCurrentUser: row.id === currentUserId,
    isLeader: row.id === partyRow.created_by_user_id,
    createdAt: row.created_at,
  }));

  return {
    party: {
      id: partyRow.id,
      name: partyRow.name,
      inviteCode: partyRow.invite_code,
      createdByUserId: partyRow.created_by_user_id,
      createdAt: partyRow.created_at,
      maxMembers: MAX_PARTY_MEMBERS,
    },
    members,
    currentUserId,
  };
}

export async function handleGetParty(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  if (!user.partyId) {
    return jsonResponse({
      ok: true,
      party: null,
      members: [],
      currentUserId: user.id,
    });
  }

  const payload = await loadPartyPayload(env.DB, user.partyId, user.id);
  if (!payload) {
    return jsonResponse({
      ok: true,
      party: null,
      members: [],
      currentUserId: user.id,
    });
  }

  return jsonResponse({ ok: true, ...payload });
}

export async function handleCreateParty(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  if (user.partyId) {
    return jsonResponse(
      { ok: false, error: "You are already in a party. Leave your current party first." },
      409,
    );
  }

  const body = await readJsonBody<{ name?: unknown }>(request);
  const rawName = typeof body?.name === "string" ? body.name.trim() : "";
  if (rawName.length < 2 || rawName.length > 40) {
    return jsonResponse(
      { ok: false, error: "Party name must be between 2 and 40 characters." },
      400,
    );
  }

  await ensureDatabaseSchema(env.DB);

  let createdPartyId: string | null = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const partyId = crypto.randomUUID();
    const inviteCode = generateInviteCode();
    const nowIso = new Date().toISOString();

    try {
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO parties (id, name, invite_code, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?)",
        ).bind(partyId, rawName, inviteCode, user.id, nowIso),
        env.DB.prepare("UPDATE users SET party_id = ? WHERE id = ?").bind(
          partyId,
          user.id,
        ),
      ]);
      createdPartyId = partyId;
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("UNIQUE") && msg.includes("invite_code")) {
        continue;
      }
      throw err;
    }
  }

  if (!createdPartyId) {
    return jsonResponse(
      { ok: false, error: "Failed to allocate unique invite code. Please retry." },
      500,
    );
  }

  const payload = await loadPartyPayload(env.DB, createdPartyId, user.id);
  return jsonResponse({ ok: true, ...payload }, 201);
}

export async function handleJoinParty(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  if (user.partyId) {
    return jsonResponse(
      { ok: false, error: "You are already in a party. Leave your current party first." },
      409,
    );
  }

  const body = await readJsonBody<{ inviteCode?: unknown }>(request);
  const normalizedCode =
    typeof body?.inviteCode === "string"
      ? normalizeInviteCode(body.inviteCode)
      : "";

  if (normalizedCode.length < 4 || normalizedCode.length > 24) {
    return jsonResponse(
      { ok: false, error: "Please enter a valid invite code." },
      400,
    );
  }

  await ensureDatabaseSchema(env.DB);

  const party = await env.DB.prepare(
    "SELECT id FROM parties WHERE UPPER(invite_code) = ?",
  )
    .bind(normalizedCode)
    .first<{ id: string }>();

  if (!party) {
    return jsonResponse(
      {
        ok: false,
        error: "Invite code not found. Double-check the code with your friend.",
      },
      404,
    );
  }

  const countRow = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM users WHERE party_id = ?",
  )
    .bind(party.id)
    .first<{ count: number }>();

  if ((countRow?.count ?? 0) >= MAX_PARTY_MEMBERS) {
    return jsonResponse(
      { ok: false, error: "This party has reached its member limit." },
      409,
    );
  }

  await env.DB.prepare("UPDATE users SET party_id = ? WHERE id = ?")
    .bind(party.id, user.id)
    .run();

  const payload = await loadPartyPayload(env.DB, party.id, user.id);
  return jsonResponse({ ok: true, ...payload }, 200);
}

export async function handleLeaveParty(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  if (!user.partyId) {
    return jsonResponse(
      { ok: false, error: "You are not currently in a party." },
      400,
    );
  }

  await ensureDatabaseSchema(env.DB);

  const oldPartyId = user.partyId;

  await env.DB.prepare("UPDATE users SET party_id = NULL WHERE id = ?")
    .bind(user.id)
    .run();

  const remainingResult = await env.DB.prepare(
    "SELECT id FROM users WHERE party_id = ? ORDER BY created_at ASC",
  )
    .bind(oldPartyId)
    .all<{ id: string }>();

  const remaining = remainingResult.results ?? [];
  if (remaining.length === 0) {
    await env.DB.prepare("DELETE FROM parties WHERE id = ?")
      .bind(oldPartyId)
      .run();
  } else {
    const partyMeta = await env.DB.prepare(
      "SELECT created_by_user_id FROM parties WHERE id = ?",
    )
      .bind(oldPartyId)
      .first<{ created_by_user_id: string }>();

    if (partyMeta?.created_by_user_id === user.id) {
      await env.DB.prepare(
        "UPDATE parties SET created_by_user_id = ? WHERE id = ?",
      )
        .bind(remaining[0].id, oldPartyId)
        .run();
    }
  }

  return jsonResponse({ ok: true, left: true });
}

export async function handleUpdateProfile(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  const body = await readJsonBody<{
    displayName?: unknown;
    classTitle?: unknown;
    timezone?: unknown;
  }>(request);

  if (!body) {
    return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400);
  }

  const setClauses: string[] = [];
  const params: unknown[] = [];

  if (body.displayName !== undefined) {
    if (typeof body.displayName !== "string") {
      return jsonResponse(
        { ok: false, error: "Display name must be a text string." },
        400,
      );
    }
    const trimmed = body.displayName.trim();
    if (trimmed.length < 1 || trimmed.length > 40) {
      return jsonResponse(
        { ok: false, error: "Display name must be between 1 and 40 characters." },
        400,
      );
    }
    setClauses.push("display_name = ?");
    params.push(trimmed);
  }

  if (body.classTitle !== undefined) {
    if (typeof body.classTitle !== "string") {
      return jsonResponse(
        { ok: false, error: "Class title must be a text string." },
        400,
      );
    }
    const trimmed = body.classTitle.trim();
    if (trimmed.length < 1 || trimmed.length > 32) {
      return jsonResponse(
        { ok: false, error: "Class title must be between 1 and 32 characters." },
        400,
      );
    }
    setClauses.push("class_title = ?");
    params.push(trimmed);
  }

  if (body.timezone !== undefined) {
    if (typeof body.timezone !== "string") {
      return jsonResponse(
        { ok: false, error: "Timezone must be an IANA timezone string." },
        400,
      );
    }
    const trimmed = body.timezone.trim();
    if (!isValidTimeZone(trimmed)) {
      return jsonResponse(
        {
          ok: false,
          error: "Invalid IANA timezone (example: Africa/Cairo or UTC).",
        },
        400,
      );
    }
    setClauses.push("timezone = ?");
    params.push(trimmed);
  }

  if (setClauses.length === 0) {
    return jsonResponse(
      { ok: false, error: "Provide at least one profile field to update." },
      400,
    );
  }

  await ensureDatabaseSchema(env.DB);
  params.push(user.id);

  await env.DB.prepare(`UPDATE users SET ${setClauses.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();

  const updatedUser = await getAuthenticatedUser(request, env);
  return jsonResponse({ ok: true, user: updatedUser });
}
