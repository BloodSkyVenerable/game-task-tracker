import { AuthEnv, getAuthenticatedUser } from "./auth";
import { ensureDatabaseSchema } from "./db";
import {
  addDaysToDateString,
  applyHpChange,
  applyXpAndLevelUp,
  calculateQuestRewards,
  computeFallenChallengeSetback,
  computeNextStreak,
  CoreStat,
  DAILY_MISSED_DAMAGE_CAP,
  diffCalendarDays,
  evaluatePotionEligibility,
  formatDateInTimeZone,
  isCoreStat,
  isQuestDifficulty,
  isValidDateString,
  MAX_REST_DAYS_PER_WEEK,
  POTION_COOLDOWN_MS,
  POTION_COST_GOLD,
  POTION_HEAL_HP,
  QuestDifficulty,
  STAT_COLUMN_MAP,
} from "./rpg";

interface ActivityJoinRow {
  id: string;
  user_id: string;
  display_name: string;
  source: string;
  external_id: string;
  occurred_on: string;
  title: string;
  primary_stat: string;
  secondary_stat: string | null;
  scoring_mode: string;
  xp_awarded: number;
  gold_awarded: number;
  challenge_points: number;
  ai_reasoning: string | null;
  raw_metrics_json: string | null;
  created_at: string;
}

interface HpLedgerJoinRow {
  id: string;
  user_id: string;
  display_name: string;
  event_date: string;
  delta_hp: number;
  reason: string;
  hp_after: number;
  gold_lost: number;
  created_at: string;
}

interface ActiveChallengeRow {
  id: string;
  mode: string;
  target_stats_json: string;
  target_points: number;
}

interface UserHpRow {
  gold: number;
  hp: number;
  max_hp: number;
  streak_days: number;
  party_id: string | null;
  last_potion_at: string | null;
  timezone: string;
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

async function readJsonBody(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return null;
    }
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parseJsonObject(
  raw: string | null | undefined,
): Record<string, unknown> {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed JSON
  }
  return {};
}

function parseStringArray(raw: string | null | undefined): string[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // Ignore malformed JSON
  }
  return [];
}

function validateRecentDateInput(
  rawDate: unknown,
  timezone: string,
): { date: string } | { error: string } {
  const todayStr = formatDateInTimeZone(new Date(), timezone);
  if (rawDate === undefined || rawDate === null || rawDate === "") {
    return { date: todayStr };
  }
  if (typeof rawDate !== "string") {
    return { error: "Date must be a YYYY-MM-DD string." };
  }
  const trimmed = rawDate.trim();
  if (!isValidDateString(trimmed)) {
    return { error: "Enter a valid calendar date in YYYY-MM-DD format." };
  }
  const diff = diffCalendarDays(todayStr, trimmed);
  if (diff < -30 || diff > 1) {
    return {
      error: "Date must be between 30 days ago and tomorrow in your timezone.",
    };
  }
  return { date: trimmed };
}

function exceedsRestWindow(
  existingDates: string[],
  candidateDate: string,
): boolean {
  const uniqueDates = Array.from(new Set([...existingDates, candidateDate])).sort();
  for (const windowStart of uniqueDates) {
    const windowEnd = addDaysToDateString(windowStart, 6);
    if (candidateDate < windowStart || candidateDate > windowEnd) {
      continue;
    }
    const countInWindow = uniqueDates.filter(
      (d) => d >= windowStart && d <= windowEnd,
    ).length;
    if (countInWindow > MAX_REST_DAYS_PER_WEEK) {
      return true;
    }
  }
  return false;
}

export async function handleListQuests(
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

  const scopeClause = user.partyId ? "u.party_id = ?" : "a.user_id = ?";
  const scopeVal = user.partyId ?? user.id;

  const activitiesResult = await env.DB.prepare(
    `SELECT
      a.id, a.user_id, u.display_name, a.source, a.external_id, a.occurred_on,
      a.title, a.primary_stat, a.secondary_stat, a.scoring_mode,
      a.xp_awarded, a.gold_awarded, a.challenge_points,
      a.ai_reasoning, a.raw_metrics_json, a.created_at
    FROM activities a
    JOIN users u ON u.id = a.user_id
    WHERE ${scopeClause}
    ORDER BY a.occurred_on DESC, a.created_at DESC
    LIMIT 20`,
  )
    .bind(scopeVal)
    .all<ActivityJoinRow>();

  const hpScopeClause = user.partyId ? "u.party_id = ?" : "h.user_id = ?";
  const hpLedgerResult = await env.DB.prepare(
    `SELECT
      h.id, h.user_id, u.display_name, h.event_date,
      h.delta_hp, h.reason, h.hp_after, h.gold_lost, h.created_at
    FROM hp_ledger h
    JOIN users u ON u.id = h.user_id
    WHERE ${hpScopeClause}
    ORDER BY h.created_at DESC
    LIMIT 15`,
  )
    .bind(scopeVal)
    .all<HpLedgerJoinRow>();

  const activities = (activitiesResult.results ?? []).map((row) => {
    const metrics = parseJsonObject(row.raw_metrics_json);
    return {
      id: row.id,
      userId: row.user_id,
      displayName: row.display_name,
      isCurrentUser: row.user_id === user.id,
      source: row.source,
      externalId: row.external_id,
      occurredOn: row.occurred_on,
      title: row.title,
      primaryStat: row.primary_stat,
      secondaryStat: row.secondary_stat,
      scoringMode: row.scoring_mode,
      difficulty:
        typeof metrics.difficulty === "string" ? metrics.difficulty : "medium",
      notes: row.ai_reasoning,
      xpAwarded: row.xp_awarded,
      goldAwarded: row.gold_awarded,
      challengePoints: row.challenge_points,
      createdAt: row.created_at,
    };
  });

  const hpLedger = (hpLedgerResult.results ?? []).map((row) => ({
    id: row.id,
    userId: row.user_id,
    displayName: row.display_name,
    isCurrentUser: row.user_id === user.id,
    eventDate: row.event_date,
    deltaHp: row.delta_hp,
    reason: row.reason,
    hpAfter: row.hp_after,
    goldLost: row.gold_lost,
    createdAt: row.created_at,
  }));

  const potionStatus = evaluatePotionEligibility(
    user.gold,
    user.hp,
    user.maxHp,
    user.lastPotionAt,
  );

  return jsonResponse({
    ok: true,
    activities,
    hpLedger,
    potionStatus,
  });
}

export async function handleLogQuest(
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

  const body = await readJsonBody(request);
  if (!body) {
    return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400);
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length < 2 || title.length > 120) {
    return jsonResponse(
      { ok: false, error: "Quest title must be between 2 and 120 characters." },
      400,
    );
  }

  const primaryRaw =
    typeof body.primaryStat === "string"
      ? body.primaryStat.trim().toUpperCase()
      : "";
  if (!isCoreStat(primaryRaw)) {
    return jsonResponse(
      {
        ok: false,
        error: "Primary stat must be one of STR, END, VIT, INT, WIS, or DIS.",
      },
      400,
    );
  }
  const primaryStat: CoreStat = primaryRaw;

  let secondaryStat: CoreStat | null = null;
  if (
    body.secondaryStat !== undefined &&
    body.secondaryStat !== null &&
    String(body.secondaryStat).trim() !== ""
  ) {
    const secRaw =
      typeof body.secondaryStat === "string"
        ? body.secondaryStat.trim().toUpperCase()
        : "";
    if (!isCoreStat(secRaw)) {
      return jsonResponse(
        {
          ok: false,
          error:
            "Secondary stat must be one of STR, END, VIT, INT, WIS, or DIS.",
        },
        400,
      );
    }
    if (secRaw === primaryStat) {
      return jsonResponse(
        { ok: false, error: "Secondary stat must differ from primary stat." },
        400,
      );
    }
    secondaryStat = secRaw;
  }

  const diffRaw =
    typeof body.difficulty === "string" && body.difficulty.trim()
      ? body.difficulty.trim().toLowerCase()
      : "medium";
  if (!isQuestDifficulty(diffRaw)) {
    return jsonResponse(
      {
        ok: false,
        error: "Difficulty must be trivial, easy, medium, hard, or epic.",
      },
      400,
    );
  }
  const difficulty: QuestDifficulty = diffRaw;

  const dateCheck = validateRecentDateInput(body.occurredOn, user.timezone);
  if ("error" in dateCheck) {
    return jsonResponse({ ok: false, error: dateCheck.error }, 400);
  }
  const occurredOn = dateCheck.date;

  let notes: string | null = null;
  if (body.notes !== undefined && body.notes !== null && body.notes !== "") {
    if (typeof body.notes !== "string") {
      return jsonResponse({ ok: false, error: "Notes must be text." }, 400);
    }
    const trimmedNotes = body.notes.trim();
    if (trimmedNotes.length > 280) {
      return jsonResponse(
        { ok: false, error: "Notes cannot exceed 280 characters." },
        400,
      );
    }
    notes = trimmedNotes || null;
  }

  await ensureDatabaseSchema(env.DB);

  const lastActivityRow = await env.DB.prepare(
    "SELECT MAX(occurred_on) AS last_date FROM activities WHERE user_id = ?",
  )
    .bind(user.id)
    .first<{ last_date: string | null }>();

  const nextStreak = computeNextStreak(
    user.streakDays,
    lastActivityRow?.last_date ?? null,
    occurredOn,
  );

  const rewards = calculateQuestRewards(
    difficulty,
    nextStreak,
    secondaryStat !== null,
  );

  let activeChallengeId: string | null = null;
  let challengePoints = 0;

  if (user.partyId) {
    const activeChallenge = await env.DB.prepare(
      "SELECT id, mode, target_stats_json, target_points FROM weekly_challenges WHERE party_id = ? AND status = 'active' LIMIT 1",
    )
      .bind(user.partyId)
      .first<ActiveChallengeRow>();

    if (activeChallenge) {
      activeChallengeId = activeChallenge.id;
      const targetStats = parseStringArray(activeChallenge.target_stats_json);
      if (targetStats.includes(primaryStat)) {
        challengePoints = rewards.challengePoints;
      } else if (secondaryStat && targetStats.includes(secondaryStat)) {
        challengePoints = Math.max(
          1,
          Math.round(rewards.challengePoints * 0.5),
        );
      }
    }
  }

  let hpRecovered = 0;
  let hpAfter = user.hp;
  let recoveryReason: string | null = null;

  if (difficulty !== "trivial" && user.hp < user.maxHp) {
    let candidateReason: string | null = null;
    let candidateAmount = 0;
    if (primaryStat === "VIT") {
      candidateReason = "vit_recovery";
      candidateAmount = 10;
    } else if (primaryStat === "STR" || primaryStat === "END") {
      candidateReason = "training_recovery";
      candidateAmount = 5;
    }

    if (candidateReason) {
      const existingRecovery = await env.DB.prepare(
        "SELECT 1 AS hit FROM hp_ledger WHERE user_id = ? AND event_date = ? AND reason = ? LIMIT 1",
      )
        .bind(user.id, occurredOn, candidateReason)
        .first<{ hit: number }>();

      if (!existingRecovery) {
        hpAfter = Math.min(user.maxHp, user.hp + candidateAmount);
        hpRecovered = hpAfter - user.hp;
        recoveryReason = candidateReason;
      }
    }
  }

  const levelResult = applyXpAndLevelUp(user.level, user.xp, rewards.xpAwarded);
  const nowIso = new Date().toISOString();
  const activityId = crypto.randomUUID();
  const externalId = crypto.randomUUID();
  const primaryCol = STAT_COLUMN_MAP[primaryStat];

  const rawMetricsJson = JSON.stringify({
    difficulty,
    notes,
    streakBonusApplied: rewards.streakBonusApplied,
  });

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO activities (
        id, user_id, source, external_id, occurred_on, title,
        primary_stat, secondary_stat, scoring_mode,
        xp_awarded, gold_awarded, challenge_points,
        ai_reasoning, raw_metrics_json, created_at
      ) VALUES (?, ?, 'manual', ?, ?, ?, ?, ?, 'deterministic', ?, ?, ?, ?, ?, ?)`,
    ).bind(
      activityId,
      user.id,
      externalId,
      occurredOn,
      title,
      primaryStat,
      secondaryStat,
      rewards.xpAwarded,
      rewards.goldAwarded,
      challengePoints,
      notes,
      rawMetricsJson,
      nowIso,
    ),
  ];

  if (secondaryStat && rewards.secondaryStatGain > 0) {
    const secondaryCol = STAT_COLUMN_MAP[secondaryStat];
    statements.push(
      env.DB.prepare(
        `UPDATE users SET
          level = ?, xp = ?, gold = gold + ?, hp = ?, streak_days = ?,
          ${primaryCol} = ${primaryCol} + ?,
          ${secondaryCol} = ${secondaryCol} + ?
        WHERE id = ?`,
      ).bind(
        levelResult.level,
        levelResult.xp,
        rewards.goldAwarded,
        hpAfter,
        nextStreak,
        rewards.primaryStatGain,
        rewards.secondaryStatGain,
        user.id,
      ),
    );
  } else {
    statements.push(
      env.DB.prepare(
        `UPDATE users SET
          level = ?, xp = ?, gold = gold + ?, hp = ?, streak_days = ?,
          ${primaryCol} = ${primaryCol} + ?
        WHERE id = ?`,
      ).bind(
        levelResult.level,
        levelResult.xp,
        rewards.goldAwarded,
        hpAfter,
        nextStreak,
        rewards.primaryStatGain,
        user.id,
      ),
    );
  }

  if (hpRecovered > 0 && recoveryReason) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO hp_ledger (
          id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      ).bind(
        crypto.randomUUID(),
        user.id,
        occurredOn,
        hpRecovered,
        recoveryReason,
        hpAfter,
        nowIso,
      ),
    );
  }

  if (activeChallengeId && challengePoints > 0) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO challenge_contributions (
          id, challenge_id, user_id, points, penalty_points, updated_at
        ) VALUES (?, ?, ?, ?, 0, ?)
        ON CONFLICT(challenge_id, user_id) DO UPDATE SET
          points = points + excluded.points,
          updated_at = excluded.updated_at`,
      ).bind(crypto.randomUUID(), activeChallengeId, user.id, challengePoints, nowIso),
    );
  }

  await env.DB.batch(statements);

  return jsonResponse(
    {
      ok: true,
      activity: {
        id: activityId,
        userId: user.id,
        displayName: user.displayName,
        isCurrentUser: true,
        source: "manual",
        externalId,
        occurredOn,
        title,
        primaryStat,
        secondaryStat,
        scoringMode: "deterministic",
        difficulty,
        notes,
        xpAwarded: rewards.xpAwarded,
        goldAwarded: rewards.goldAwarded,
        challengePoints,
        createdAt: nowIso,
      },
      progression: {
        level: levelResult.level,
        xp: levelResult.xp,
        xpForNextLevel: levelResult.xpForNextLevel,
        levelsGained: levelResult.levelsGained,
        xpAwarded: rewards.xpAwarded,
        goldAwarded: rewards.goldAwarded,
        streakDays: nextStreak,
        streakBonusApplied: rewards.streakBonusApplied,
        primaryStat,
        primaryStatGain: rewards.primaryStatGain,
        secondaryStat,
        secondaryStatGain: rewards.secondaryStatGain,
        challengePoints,
        hpRecovered,
        hpAfter,
      },
    },
    201,
  );
}

export async function handleDrinkPotion(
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

  const row = await env.DB.prepare(
    "SELECT gold, hp, max_hp, streak_days, party_id, last_potion_at, timezone FROM users WHERE id = ?",
  )
    .bind(user.id)
    .first<UserHpRow>();

  if (!row) {
    return jsonResponse({ ok: false, error: "User record not found." }, 404);
  }

  const nowMs = Date.now();
  const eligibility = evaluatePotionEligibility(
    row.gold,
    row.hp,
    row.max_hp,
    row.last_potion_at,
    nowMs,
  );

  if (!eligibility.canDrink) {
    return jsonResponse(
      {
        ok: false,
        error: eligibility.reason || "Cannot drink a Healing Potion right now.",
        potionStatus: eligibility,
      },
      eligibility.code === "cooldown" ? 429 : 400,
    );
  }

  const hpAfter = Math.min(row.max_hp, row.hp + POTION_HEAL_HP);
  const healed = hpAfter - row.hp;
  const goldAfter = row.gold - POTION_COST_GOLD;
  const nowIso = new Date(nowMs).toISOString();
  const eventDate = formatDateInTimeZone(new Date(nowMs), row.timezone);
  const nextAvailableAt = new Date(nowMs + POTION_COOLDOWN_MS).toISOString();

  await env.DB.batch([
    env.DB.prepare(
      "UPDATE users SET gold = ?, hp = ?, last_potion_at = ? WHERE id = ?",
    ).bind(goldAfter, hpAfter, nowIso, user.id),
    env.DB.prepare(
      `INSERT INTO hp_ledger (
        id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
      ) VALUES (?, ?, ?, ?, 'potion', ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      user.id,
      eventDate,
      healed,
      hpAfter,
      POTION_COST_GOLD,
      nowIso,
    ),
  ]);

  return jsonResponse({
    ok: true,
    hpBefore: row.hp,
    hpAfter,
    healed,
    goldAfter,
    nextAvailableAt,
  });
}

export async function handleLogHpEvent(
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

  const body = await readJsonBody(request);
  if (!body) {
    return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400);
  }

  const eventType =
    typeof body.eventType === "string" ? body.eventType.trim() : "";
  if (
    eventType !== "missed_daily" &&
    eventType !== "ghost_day" &&
    eventType !== "rest_grace"
  ) {
    return jsonResponse(
      {
        ok: false,
        error: "Event type must be missed_daily, ghost_day, or rest_grace.",
      },
      400,
    );
  }

  await ensureDatabaseSchema(env.DB);

  const row = await env.DB.prepare(
    "SELECT gold, hp, max_hp, streak_days, party_id, last_potion_at, timezone FROM users WHERE id = ?",
  )
    .bind(user.id)
    .first<UserHpRow>();

  if (!row) {
    return jsonResponse({ ok: false, error: "User record not found." }, 404);
  }

  const dateCheck = validateRecentDateInput(body.eventDate, row.timezone);
  if ("error" in dateCheck) {
    return jsonResponse({ ok: false, error: dateCheck.error }, 400);
  }
  const eventDate = dateCheck.date;

  let deltaHp = 0;

  if (eventType === "missed_daily") {
    let count = 1;
    if (body.count !== undefined && body.count !== null && body.count !== "") {
      const parsedCount = Number(body.count);
      if (!Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > 3) {
        return jsonResponse(
          { ok: false, error: "Missed quest count must be 1, 2, or 3." },
          400,
        );
      }
      count = parsedCount;
    }

    const lossRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(ABS(delta_hp)), 0) AS total FROM hp_ledger WHERE user_id = ? AND event_date = ? AND reason = 'missed_daily'",
    )
      .bind(user.id, eventDate)
      .first<{ total: number }>();

    const existingLoss = lossRow?.total ?? 0;
    if (existingLoss >= DAILY_MISSED_DAMAGE_CAP) {
      return jsonResponse(
        {
          ok: false,
          error:
            "Daily missed-quest damage cap (-45 HP) already reached for this date.",
        },
        400,
      );
    }

    const actualLoss = Math.min(
      count * 15,
      DAILY_MISSED_DAMAGE_CAP - existingLoss,
    );
    deltaHp = -actualLoss;
  } else if (eventType === "ghost_day") {
    const existingGhost = await env.DB.prepare(
      "SELECT 1 AS hit FROM hp_ledger WHERE user_id = ? AND event_date = ? AND reason = 'ghost_day' LIMIT 1",
    )
      .bind(user.id, eventDate)
      .first<{ hit: number }>();

    if (existingGhost) {
      return jsonResponse(
        {
          ok: false,
          error: "Ghost day penalty already recorded for this date.",
        },
        400,
      );
    }
    deltaHp = -10;
  } else if (eventType === "rest_grace") {
    const windowStart = addDaysToDateString(eventDate, -6);
    const windowEnd = addDaysToDateString(eventDate, 6);
    const restRows = await env.DB.prepare(
      "SELECT event_date FROM hp_ledger WHERE user_id = ? AND reason = 'rest_grace' AND event_date >= ? AND event_date <= ?",
    )
      .bind(user.id, windowStart, windowEnd)
      .all<{ event_date: string }>();

    const existingDates = (restRows.results ?? []).map((r) => r.event_date);
    if (existingDates.includes(eventDate)) {
      return jsonResponse(
        {
          ok: false,
          error: "Planned rest day already recorded for this date.",
        },
        400,
      );
    }

    if (exceedsRestWindow(existingDates, eventDate)) {
      return jsonResponse(
        {
          ok: false,
          error: "Planned rest days are capped at 2 per 7-day window.",
        },
        400,
      );
    }

    deltaHp = 0;
  }

  const outcome = applyHpChange({
    hp: row.hp,
    maxHp: row.max_hp,
    gold: row.gold,
    deltaHp,
  });

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const statements: D1PreparedStatement[] = [];
  let challengeSetback: {
    challengeId: string;
    mode: "coop" | "pvp";
    points: number;
    effect: "party_penalty" | "opponent_bonus";
    affectedUserIds?: string[];
  } | null = null;

  if (!outcome.fallen) {
    if (deltaHp !== 0) {
      statements.push(
        env.DB.prepare("UPDATE users SET hp = ? WHERE id = ?").bind(
          outcome.hpAfter,
          user.id,
        ),
      );
    }
    statements.push(
      env.DB.prepare(
        `INSERT INTO hp_ledger (
          id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      ).bind(
        crypto.randomUUID(),
        user.id,
        eventDate,
        deltaHp,
        eventType,
        outcome.hpAfter,
        nowIso,
      ),
    );
  } else {
    const reviveIso = new Date(nowMs + 1).toISOString();
    statements.push(
      env.DB.prepare(
        "UPDATE users SET hp = ?, gold = ?, streak_days = 0 WHERE id = ?",
      ).bind(outcome.hpAfter, outcome.goldAfter, user.id),
      env.DB.prepare(
        `INSERT INTO hp_ledger (
          id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
        ) VALUES (?, ?, ?, ?, ?, 0, 0, ?)`,
      ).bind(
        crypto.randomUUID(),
        user.id,
        eventDate,
        deltaHp,
        eventType,
        nowIso,
      ),
      env.DB.prepare(
        `INSERT INTO hp_ledger (
          id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
        ) VALUES (?, ?, ?, ?, 'fallen_penalty', ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        user.id,
        eventDate,
        outcome.hpAfter,
        outcome.hpAfter,
        outcome.goldLost,
        reviveIso,
      ),
    );

    if (row.party_id) {
      const activeChallenge = await env.DB.prepare(
        "SELECT id, mode, target_stats_json, target_points FROM weekly_challenges WHERE party_id = ? AND status = 'active' LIMIT 1",
      )
        .bind(row.party_id)
        .first<ActiveChallengeRow>();

      if (activeChallenge) {
        const mode: "coop" | "pvp" =
          activeChallenge.mode === "pvp" ? "pvp" : "coop";
        const setbackPts = computeFallenChallengeSetback(
          mode,
          activeChallenge.target_points,
        );

        if (mode === "coop") {
          statements.push(
            env.DB.prepare(
              `INSERT INTO challenge_contributions (
                id, challenge_id, user_id, points, penalty_points, updated_at
              ) VALUES (?, ?, ?, 0, ?, ?)
              ON CONFLICT(challenge_id, user_id) DO UPDATE SET
                penalty_points = penalty_points + excluded.penalty_points,
                updated_at = excluded.updated_at`,
            ).bind(
              crypto.randomUUID(),
              activeChallenge.id,
              user.id,
              setbackPts,
              nowIso,
            ),
          );
          challengeSetback = {
            challengeId: activeChallenge.id,
            mode: "coop",
            points: setbackPts,
            effect: "party_penalty",
          };
        } else {
          const opponentsResult = await env.DB.prepare(
            "SELECT id FROM users WHERE party_id = ? AND id != ?",
          )
            .bind(row.party_id, user.id)
            .all<{ id: string }>();

          const opponentIds = (opponentsResult.results ?? []).map((o) => o.id);
          for (const oppId of opponentIds) {
            statements.push(
              env.DB.prepare(
                `INSERT INTO challenge_contributions (
                  id, challenge_id, user_id, points, penalty_points, updated_at
                ) VALUES (?, ?, ?, ?, 0, ?)
                ON CONFLICT(challenge_id, user_id) DO UPDATE SET
                  points = points + excluded.points,
                  updated_at = excluded.updated_at`,
              ).bind(
                crypto.randomUUID(),
                activeChallenge.id,
                oppId,
                setbackPts,
                nowIso,
              ),
            );
          }

          challengeSetback = {
            challengeId: activeChallenge.id,
            mode: "pvp",
            points: setbackPts,
            effect: "opponent_bonus",
            affectedUserIds: opponentIds,
          };
        }
      }
    }
  }

  await env.DB.batch(statements);

  return jsonResponse({
    ok: true,
    eventType,
    eventDate,
    deltaHp,
    fallen: outcome.fallen,
    hpAfter: outcome.hpAfter,
    goldLost: outcome.goldLost,
    goldAfter: outcome.goldAfter,
    streakReset: outcome.streakReset,
    challengeSetback,
  });
}
