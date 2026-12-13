import { AuthEnv, getAuthenticatedUser } from "./auth";
import { ensureDatabaseSchema } from "./db";
import {
  addDaysToDateString,
  applyXpAndLevelUp,
  CHALLENGE_PRESETS,
  CoreStat,
  findChallengePreset,
  findChallengePresetByTitle,
  formatDateInTimeZone,
  isCoreStat,
} from "./rpg";

interface ChallengeRow {
  id: string;
  party_id: string;
  week_start: string;
  week_end: string;
  mode: string;
  title: string;
  target_stats_json: string;
  target_points: number;
  gold_wager: number;
  status: string;
  winner_user_id: string | null;
  created_at: string;
  winner_name?: string | null;
}

interface PartyMemberChallengeRow {
  id: string;
  display_name: string;
  level: number;
  xp: number;
  gold: number;
}

interface ContributionRow {
  user_id: string;
  points: number;
  penalty_points: number;
  updated_at: string;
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

async function readOptionalJsonBody(
  request: Request,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false }> {
  const raw = await request.text();
  if (!raw || !raw.trim()) {
    return { ok: true, data: {} };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

function parseTargetStats(raw: string | null | undefined): CoreStat[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const stats: CoreStat[] = [];
    for (const item of parsed) {
      if (typeof item === "string") {
        const upper = item.trim().toUpperCase();
        if (isCoreStat(upper) && !stats.includes(upper)) {
          stats.push(upper);
        }
      }
    }
    return stats;
  } catch {
    return [];
  }
}

async function hydrateChallenge(
  db: D1Database,
  row: ChallengeRow,
  currentUserId: string,
) {
  const membersResult = await db
    .prepare(
      "SELECT id, display_name, level, xp, gold FROM users WHERE party_id = ? ORDER BY created_at ASC",
    )
    .bind(row.party_id)
    .all<PartyMemberChallengeRow>();

  const contribsResult = await db
    .prepare(
      "SELECT user_id, points, penalty_points, updated_at FROM challenge_contributions WHERE challenge_id = ?",
    )
    .bind(row.id)
    .all<ContributionRow>();

  const contribByUser = new Map<string, ContributionRow>();
  for (const c of contribsResult.results ?? []) {
    contribByUser.set(c.user_id, c);
  }

  let sharedPoints = 0;
  let sharedPenaltyPoints = 0;
  let sharedNetPoints = 0;

  const contributions = (membersResult.results ?? []).map((member) => {
    const entry = contribByUser.get(member.id);
    const points = entry?.points ?? 0;
    const penaltyPoints = entry?.penalty_points ?? 0;
    const netPoints = Math.max(0, points - penaltyPoints);
    const progressPct =
      row.target_points > 0
        ? Math.min(100, Math.round((netPoints / row.target_points) * 100))
        : 0;

    sharedPoints += points;
    sharedPenaltyPoints += penaltyPoints;
    sharedNetPoints += netPoints;

    return {
      userId: member.id,
      displayName: member.display_name,
      isCurrentUser: member.id === currentUserId,
      points,
      penaltyPoints,
      netPoints,
      progressPct,
      updatedAt: entry?.updated_at ?? null,
    };
  });

  const mode: "coop" | "pvp" = row.mode === "pvp" ? "pvp" : "coop";
  const topPvpPoints =
    contributions.length > 0
      ? Math.max(...contributions.map((c) => c.netPoints))
      : 0;

  const progressPct =
    row.target_points > 0
      ? Math.min(
          100,
          Math.round(
            ((mode === "coop" ? sharedNetPoints : topPvpPoints) /
              row.target_points) *
              100,
          ),
        )
      : 0;

  const preset = findChallengePresetByTitle(row.title);
  const rewardPreview = {
    gold: preset?.rewardGold ?? (mode === "pvp" ? 200 : 250),
    xp: preset?.rewardXp ?? (mode === "pvp" ? 250 : 300),
  };

  return {
    id: row.id,
    partyId: row.party_id,
    title: row.title,
    mode,
    targetStats: parseTargetStats(row.target_stats_json),
    targetPoints: row.target_points,
    goldWager: row.gold_wager,
    weekStart: row.week_start,
    weekEnd: row.week_end,
    status: row.status,
    winnerUserId: row.winner_user_id,
    createdAt: row.created_at,
    sharedPoints,
    sharedPenaltyPoints,
    sharedNetPoints,
    progressPct,
    targetMet:
      mode === "coop"
        ? sharedNetPoints >= row.target_points
        : topPvpPoints >= row.target_points,
    rewardPreview,
    contributions,
  };
}

export async function handleGetActiveChallenge(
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

  await ensureDatabaseSchema(env.DB);

  if (!user.partyId) {
    return jsonResponse({
      ok: true,
      activeChallenge: null,
      recentChallenges: [],
      presets: CHALLENGE_PRESETS,
    });
  }

  const activeRow = await env.DB.prepare(
    "SELECT * FROM weekly_challenges WHERE party_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1",
  )
    .bind(user.partyId)
    .first<ChallengeRow>();

  const activeChallenge = activeRow
    ? await hydrateChallenge(env.DB, activeRow, user.id)
    : null;

  const recentResult = await env.DB.prepare(
    `SELECT wc.*, wu.display_name AS winner_name
     FROM weekly_challenges wc
     LEFT JOIN users wu ON wu.id = wc.winner_user_id
     WHERE wc.party_id = ? AND wc.status != 'active'
     ORDER BY wc.created_at DESC
     LIMIT 5`,
  )
    .bind(user.partyId)
    .all<ChallengeRow>();

  const recentChallenges = (recentResult.results ?? []).map((row) => ({
    id: row.id,
    title: row.title,
    mode: row.mode === "pvp" ? "pvp" : "coop",
    targetStats: parseTargetStats(row.target_stats_json),
    targetPoints: row.target_points,
    goldWager: row.gold_wager,
    weekStart: row.week_start,
    weekEnd: row.week_end,
    status: row.status,
    winnerUserId: row.winner_user_id,
    winnerName: row.winner_name ?? null,
    createdAt: row.created_at,
  }));

  return jsonResponse({
    ok: true,
    activeChallenge,
    recentChallenges,
    presets: CHALLENGE_PRESETS,
  });
}

export async function handleCreateChallenge(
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
      { ok: false, error: "Join or create a party before launching a challenge." },
      400,
    );
  }

  const parsed = await readOptionalJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400);
  }
  const body = parsed.data;

  await ensureDatabaseSchema(env.DB);

  const existingActive = await env.DB.prepare(
    "SELECT id FROM weekly_challenges WHERE party_id = ? AND status = 'active' LIMIT 1",
  )
    .bind(user.partyId)
    .first<{ id: string }>();

  if (existingActive) {
    return jsonResponse(
      {
        ok: false,
        error: "An active Weekly Challenge is already running. Settle or cancel it first.",
      },
      409,
    );
  }

  const presetId =
    typeof body.presetId === "string" ? body.presetId.trim() : "";
  const preset = presetId ? findChallengePreset(presetId) : undefined;
  if (presetId && !preset) {
    return jsonResponse({ ok: false, error: "Unknown challenge preset." }, 400);
  }

  const title =
    typeof body.title === "string" && body.title.trim()
      ? body.title.trim()
      : preset?.title ?? "Weekly Party Challenge";
  if (title.length < 2 || title.length > 80) {
    return jsonResponse(
      { ok: false, error: "Challenge title must be between 2 and 80 characters." },
      400,
    );
  }

  const rawMode =
    typeof body.mode === "string" && body.mode.trim()
      ? body.mode.trim().toLowerCase()
      : preset?.mode ?? "coop";
  if (rawMode !== "coop" && rawMode !== "pvp") {
    return jsonResponse(
      { ok: false, error: "Challenge mode must be coop or pvp." },
      400,
    );
  }
  const mode: "coop" | "pvp" = rawMode;

  let targetStats: CoreStat[] = preset ? [...preset.targetStats] : ["INT", "DIS"];
  if (body.targetStats !== undefined) {
    if (!Array.isArray(body.targetStats)) {
      return jsonResponse(
        { ok: false, error: "targetStats must be an array of core stats." },
        400,
      );
    }
    const cleaned: CoreStat[] = [];
    for (const item of body.targetStats) {
      if (typeof item !== "string") {
        return jsonResponse(
          { ok: false, error: "Each target stat must be a string." },
          400,
        );
      }
      const upper = item.trim().toUpperCase();
      if (!isCoreStat(upper)) {
        return jsonResponse(
          { ok: false, error: `Unknown target stat: ${item}` },
          400,
        );
      }
      if (!cleaned.includes(upper)) {
        cleaned.push(upper);
      }
    }
    if (cleaned.length < 1 || cleaned.length > 6) {
      return jsonResponse(
        { ok: false, error: "Select between 1 and 6 target stats." },
        400,
      );
    }
    targetStats = cleaned;
  }

  const rawTargetPoints =
    body.targetPoints !== undefined &&
    body.targetPoints !== null &&
    body.targetPoints !== ""
      ? Number(body.targetPoints)
      : preset?.targetPoints ?? 180;
  if (
    !Number.isInteger(rawTargetPoints) ||
    rawTargetPoints < 40 ||
    rawTargetPoints > 2000
  ) {
    return jsonResponse(
      {
        ok: false,
        error: "Target points must be a whole number between 40 and 2000.",
      },
      400,
    );
  }

  let goldWager = 0;
  if (mode === "pvp") {
    const rawWager =
      body.goldWager !== undefined &&
      body.goldWager !== null &&
      body.goldWager !== ""
        ? Number(body.goldWager)
        : 0;
    if (!Number.isInteger(rawWager) || rawWager < 0 || rawWager > 500) {
      return jsonResponse(
        {
          ok: false,
          error: "PvP Gold wager must be a whole number between 0 and 500.",
        },
        400,
      );
    }
    goldWager = rawWager;
  }

  const rawDuration =
    body.durationDays !== undefined &&
    body.durationDays !== null &&
    body.durationDays !== ""
      ? Number(body.durationDays)
      : 7;
  if (!Number.isInteger(rawDuration) || rawDuration < 3 || rawDuration > 14) {
    return jsonResponse(
      { ok: false, error: "Duration days must be between 3 and 14." },
      400,
    );
  }

  const weekStart = formatDateInTimeZone(new Date(), user.timezone);
  const weekEnd = addDaysToDateString(weekStart, rawDuration - 1);
  const nowIso = new Date().toISOString();
  const challengeId = crypto.randomUUID();
  const targetStatsJson = JSON.stringify(targetStats);

  const membersResult = await env.DB.prepare(
    "SELECT id FROM users WHERE party_id = ?",
  )
    .bind(user.partyId)
    .all<{ id: string }>();

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO weekly_challenges (
        id, party_id, week_start, week_end, mode, title,
        target_stats_json, target_points, gold_wager, status, winner_user_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?)`,
    ).bind(
      challengeId,
      user.partyId,
      weekStart,
      weekEnd,
      mode,
      title,
      targetStatsJson,
      rawTargetPoints,
      goldWager,
      nowIso,
    ),
  ];

  for (const m of membersResult.results ?? []) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO challenge_contributions (
          id, challenge_id, user_id, points, penalty_points, updated_at
        ) VALUES (?, ?, ?, 0, 0, ?)`,
      ).bind(crypto.randomUUID(), challengeId, m.id, nowIso),
    );
  }

  await env.DB.batch(statements);

  const createdRow = await env.DB.prepare(
    "SELECT * FROM weekly_challenges WHERE id = ?",
  )
    .bind(challengeId)
    .first<ChallengeRow>();

  const activeChallenge = createdRow
    ? await hydrateChallenge(env.DB, createdRow, user.id)
    : null;

  return jsonResponse({ ok: true, activeChallenge }, 201);
}

export async function handleSettleChallenge(
  request: Request,
  env: AuthEnv,
  challengeId: string,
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
      { ok: false, error: "You must belong to a party to settle challenges." },
      400,
    );
  }

  const parsed = await readOptionalJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400);
  }
  const action =
    typeof parsed.data.action === "string" && parsed.data.action.trim()
      ? parsed.data.action.trim().toLowerCase()
      : "settle";
  if (action !== "settle" && action !== "cancel") {
    return jsonResponse(
      { ok: false, error: "Action must be settle or cancel." },
      400,
    );
  }

  await ensureDatabaseSchema(env.DB);

  const challenge = await env.DB.prepare(
    "SELECT * FROM weekly_challenges WHERE id = ? AND party_id = ?",
  )
    .bind(challengeId, user.partyId)
    .first<ChallengeRow>();

  if (!challenge) {
    return jsonResponse({ ok: false, error: "Challenge not found." }, 404);
  }

  if (challenge.status !== "active") {
    return jsonResponse(
      { ok: false, error: "Challenge has already been closed." },
      409,
    );
  }

  if (action === "cancel") {
    await env.DB.prepare(
      "UPDATE weekly_challenges SET status = 'cancelled' WHERE id = ?",
    )
      .bind(challengeId)
      .run();

    return jsonResponse({
      ok: true,
      status: "cancelled",
      winnerUserId: null,
      payouts: [],
      summary: `${challenge.title} cancelled.`,
    });
  }

  const membersResult = await env.DB.prepare(
    "SELECT id, display_name, level, xp, gold FROM users WHERE party_id = ? ORDER BY created_at ASC",
  )
    .bind(user.partyId)
    .all<PartyMemberChallengeRow>();

  const contribsResult = await env.DB.prepare(
    "SELECT user_id, points, penalty_points, updated_at FROM challenge_contributions WHERE challenge_id = ?",
  )
    .bind(challengeId)
    .all<ContributionRow>();

  const contribByUser = new Map<string, ContributionRow>();
  for (const c of contribsResult.results ?? []) {
    contribByUser.set(c.user_id, c);
  }

  const participants = (membersResult.results ?? []).map((m) => {
    const c = contribByUser.get(m.id);
    const points = c?.points ?? 0;
    const penaltyPoints = c?.penalty_points ?? 0;
    const netPoints = Math.max(0, points - penaltyPoints);
    return {
      id: m.id,
      displayName: m.display_name,
      level: m.level,
      xp: m.xp,
      gold: m.gold,
      netPoints,
    };
  });

  const statements: D1PreparedStatement[] = [];
  const payouts: Array<{
    userId: string;
    displayName: string;
    goldDelta: number;
    xpAwarded: number;
    newLevel: number;
    levelsGained: number;
  }> = [];

  let nextStatus: "completed" | "failed" = "failed";
  let winnerUserId: string | null = null;
  let summary = "";

  const mode: "coop" | "pvp" = challenge.mode === "pvp" ? "pvp" : "coop";

  if (mode === "coop") {
    const totalNet = participants.reduce((acc, p) => acc + p.netPoints, 0);
    if (totalNet >= challenge.target_points) {
      nextStatus = "completed";
      const preset = findChallengePresetByTitle(challenge.title);
      const rewardGold = preset?.rewardGold ?? 250;
      const rewardXp = preset?.rewardXp ?? 300;

      statements.push(
        env.DB.prepare(
          "UPDATE weekly_challenges SET status = 'completed', winner_user_id = NULL WHERE id = ?",
        ).bind(challengeId),
      );

      for (const p of participants) {
        const prog = applyXpAndLevelUp(p.level, p.xp, rewardXp);
        statements.push(
          env.DB.prepare(
            "UPDATE users SET level = ?, xp = ?, gold = gold + ? WHERE id = ?",
          ).bind(prog.level, prog.xp, rewardGold, p.id),
        );
        payouts.push({
          userId: p.id,
          displayName: p.displayName,
          goldDelta: rewardGold,
          xpAwarded: rewardXp,
          newLevel: prog.level,
          levelsGained: prog.levelsGained,
        });
      }

      summary = `Co-op victory (${totalNet}/${challenge.target_points} pts)! Each adventurer earned +${rewardGold} Gold and +${rewardXp} XP.`;
    } else {
      nextStatus = "failed";
      statements.push(
        env.DB.prepare(
          "UPDATE weekly_challenges SET status = 'failed', winner_user_id = NULL WHERE id = ?",
        ).bind(challengeId),
      );
      summary = `Co-op target missed (${totalNet}/${challenge.target_points} pts). No victory rewards paid out.`;
    }
  } else {
    const sorted = [...participants].sort((a, b) => b.netPoints - a.netPoints);
    const topScore = sorted[0]?.netPoints ?? 0;

    if (sorted.length === 0 || topScore <= 0) {
      nextStatus = "failed";
      statements.push(
        env.DB.prepare(
          "UPDATE weekly_challenges SET status = 'failed', winner_user_id = NULL WHERE id = ?",
        ).bind(challengeId),
      );
      summary = "PvP duel ended with zero net points recorded.";
    } else if (sorted.length >= 2 && sorted[0].netPoints === sorted[1].netPoints) {
      nextStatus = "completed";
      winnerUserId = null;
      const tieXp = 100;

      statements.push(
        env.DB.prepare(
          "UPDATE weekly_challenges SET status = 'completed', winner_user_id = NULL WHERE id = ?",
        ).bind(challengeId),
      );

      for (const p of sorted) {
        if (p.netPoints === topScore) {
          const prog = applyXpAndLevelUp(p.level, p.xp, tieXp);
          statements.push(
            env.DB.prepare(
              "UPDATE users SET level = ?, xp = ? WHERE id = ?",
            ).bind(prog.level, prog.xp, p.id),
          );
          payouts.push({
            userId: p.id,
            displayName: p.displayName,
            goldDelta: 0,
            xpAwarded: tieXp,
            newLevel: prog.level,
            levelsGained: prog.levelsGained,
          });
        }
      }

      summary = `PvP draw at ${topScore} pts! Tied leaders earned +${tieXp} XP each (wager returned).`;
    } else {
      nextStatus = "completed";
      const winner = sorted[0];
      const runnerUp = sorted[1] ?? null;
      winnerUserId = winner.id;

      const wagerTransfer =
        challenge.gold_wager > 0 && runnerUp
          ? Math.min(runnerUp.gold, challenge.gold_wager)
          : 0;
      const winnerGoldGain = 200 + wagerTransfer;
      const winnerXpGain = 250;
      const winnerProg = applyXpAndLevelUp(
        winner.level,
        winner.xp,
        winnerXpGain,
      );

      statements.push(
        env.DB.prepare(
          "UPDATE weekly_challenges SET status = 'completed', winner_user_id = ? WHERE id = ?",
        ).bind(winner.id, challengeId),
        env.DB.prepare(
          "UPDATE users SET level = ?, xp = ?, gold = gold + ? WHERE id = ?",
        ).bind(winnerProg.level, winnerProg.xp, winnerGoldGain, winner.id),
      );

      payouts.push({
        userId: winner.id,
        displayName: winner.displayName,
        goldDelta: winnerGoldGain,
        xpAwarded: winnerXpGain,
        newLevel: winnerProg.level,
        levelsGained: winnerProg.levelsGained,
      });

      if (wagerTransfer > 0 && runnerUp) {
        statements.push(
          env.DB.prepare("UPDATE users SET gold = gold - ? WHERE id = ?").bind(
            wagerTransfer,
            runnerUp.id,
          ),
        );
        payouts.push({
          userId: runnerUp.id,
          displayName: runnerUp.displayName,
          goldDelta: -wagerTransfer,
          xpAwarded: 0,
          newLevel: runnerUp.level,
          levelsGained: 0,
        });
      }

      summary = `${winner.displayName} won the PvP duel (${winner.netPoints} pts) for +${winnerGoldGain} Gold and +${winnerXpGain} XP!`;
    }
  }

  await env.DB.batch(statements);

  return jsonResponse({
    ok: true,
    status: nextStatus,
    winnerUserId,
    payouts,
    summary,
  });
}
