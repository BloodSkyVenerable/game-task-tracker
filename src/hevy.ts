import { AuthEnv, getAuthenticatedUser } from "./auth";
import { decryptJson, isEncryptionKeyConfigured } from "./crypto";
import { ensureDatabaseSchema } from "./db";
import {
  HEVY_DAILY_XP_CAP,
  HEVY_RETROACTIVE_WINDOW_DAYS,
  NormalizedWorkout,
  normalizeHevyApiWorkout,
  parseHevyOrStrongCsv,
  scoreWorkout,
} from "./fitness-parser";
import {
  addDaysToDateString,
  applyXpAndLevelUp,
  computeNextStreak,
  CoreStat,
  formatDateInTimeZone,
  isCoreStat,
  isValidDateString,
  STAT_COLUMN_MAP,
} from "./rpg";

export interface HevyEnv extends AuthEnv {
  HEVY_API_BASE?: string;
}

export class HevyApiError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "HevyApiError";
    this.statusCode = statusCode;
  }
}

export interface HevySyncSummary {
  provider: "hevy";
  mode: "api" | "csv";
  workoutsScanned: number;
  workoutsIngested: number;
  skippedAlreadySynced: number;
  skippedTooOld: number;
  skippedUnqualified: number;
  totalSets: number;
  totalVolumeKg: number;
  totalXpAwarded: number;
  totalGoldAwarded: number;
  totalChallengePoints: number;
  totalHpRecovered: number;
  cappedCount: number;
}

interface HevyConnRow {
  encrypted_secrets: string;
  config_json: string;
  status: string;
}

interface FreshUserRow {
  id: string;
  party_id: string | null;
  timezone: string;
  level: number;
  xp: number;
  gold: number;
  hp: number;
  max_hp: number;
  streak_days: number;
}

interface ActiveChallengeRow {
  id: string;
  mode: string;
  target_stats_json: string;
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

function parseJsonObject(
  raw: string | null | undefined,
): Record<string, unknown> {
  if (!raw) return {};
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

function parseTargetStats(raw: string | null | undefined): CoreStat[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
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

function mapHevyHttpError(status: number): HevyApiError {
  if (status === 401 || status === 403) {
    return new HevyApiError(
      401,
      "Invalid or expired Hevy API key. Update your Hevy key in BYOK Key Vault.",
    );
  }
  if (status === 429) {
    return new HevyApiError(
      429,
      "Hevy API rate limit reached (429). Wait a moment and try again.",
    );
  }
  return new HevyApiError(
    502,
    `Hevy API returned HTTP ${status} while fetching workouts.`,
  );
}

async function ingestNormalizedWorkoutsForUser(
  db: D1Database,
  userId: string,
  workouts: NormalizedWorkout[],
  mode: "api" | "csv",
  triggerType: "manual" | "cron",
  updateConnectionMeta: boolean,
  startedAt: string,
): Promise<{
  summary: HevySyncSummary;
  levelAfter: number;
  xpAfter: number;
  goldAfter: number;
  hpAfter: number;
  streakDaysAfter: number;
}> {
  const freshUser = await db
    .prepare(
      "SELECT id, party_id, timezone, level, xp, gold, hp, max_hp, streak_days FROM users WHERE id = ?",
    )
    .bind(userId)
    .first<FreshUserRow>();

  if (!freshUser) {
    throw new HevyApiError(404, "User account not found.");
  }

  const nowIso = new Date().toISOString();
  const todayStr = formatDateInTimeZone(new Date(), freshUser.timezone);
  const retroCutoffDate = addDaysToDateString(
    todayStr,
    -HEVY_RETROACTIVE_WINDOW_DAYS,
  );

  const existingActRes = await db
    .prepare(
      "SELECT external_id FROM activities WHERE user_id = ? AND source = 'hevy'",
    )
    .bind(userId)
    .all<{ external_id: string }>();
  const existingActivityIds = new Set(
    (existingActRes.results ?? []).map((r) => r.external_id),
  );

  const dailyXpRes = await db
    .prepare(
      "SELECT occurred_on, COALESCE(SUM(xp_awarded), 0) AS total_xp FROM activities WHERE user_id = ? AND source = 'hevy' GROUP BY occurred_on",
    )
    .bind(userId)
    .all<{ occurred_on: string; total_xp: number }>();
  const dailyHevyXp = new Map<string, number>();
  for (const row of dailyXpRes.results ?? []) {
    dailyHevyXp.set(row.occurred_on, row.total_xp);
  }

  const recoveryRes = await db
    .prepare(
      "SELECT event_date FROM hp_ledger WHERE user_id = ? AND reason = 'training_recovery'",
    )
    .bind(userId)
    .all<{ event_date: string }>();
  const recoveryDates = new Set(
    (recoveryRes.results ?? []).map((r) => r.event_date),
  );

  const lastActivityRow = await db
    .prepare(
      "SELECT MAX(occurred_on) AS last_date FROM activities WHERE user_id = ?",
    )
    .bind(userId)
    .first<{ last_date: string | null }>();

  let activeChallenge: ActiveChallengeRow | null = null;
  let activeTargetStats: CoreStat[] = [];
  if (freshUser.party_id) {
    activeChallenge = await db
      .prepare(
        "SELECT id, mode, target_stats_json FROM weekly_challenges WHERE party_id = ? AND status = 'active' LIMIT 1",
      )
      .bind(freshUser.party_id)
      .first<ActiveChallengeRow>();
    if (activeChallenge) {
      activeTargetStats = parseTargetStats(activeChallenge.target_stats_json);
    }
  }

  const sortedWorkouts = [...workouts].sort(
    (a, b) =>
      a.startTimeIso.localeCompare(b.startTimeIso) ||
      a.externalId.localeCompare(b.externalId),
  );

  let runningLevel = freshUser.level;
  let runningXp = freshUser.xp;
  let runningGold = freshUser.gold;
  let runningHp = freshUser.hp;
  let runningStreak = freshUser.streak_days;
  let runningLastDate = lastActivityRow?.last_date ?? null;

  const statGains: Record<CoreStat, number> = {
    STR: 0,
    END: 0,
    VIT: 0,
    INT: 0,
    WIS: 0,
    DIS: 0,
  };

  let workoutsIngested = 0;
  let skippedAlreadySynced = 0;
  let skippedTooOld = 0;
  let skippedUnqualified = 0;
  let totalSets = 0;
  let totalVolumeKg = 0;
  let totalXpAwarded = 0;
  let totalGoldAwarded = 0;
  let totalChallengePoints = 0;
  let totalHpRecovered = 0;
  let cappedCount = 0;

  const statements: D1PreparedStatement[] = [];

  for (const workout of sortedWorkouts) {
    const rawOccurred =
      workout.occurredOnHint && isValidDateString(workout.occurredOnHint)
        ? workout.occurredOnHint
        : formatDateInTimeZone(new Date(workout.startTimeIso), freshUser.timezone);
    const occurredOn = rawOccurred > todayStr ? todayStr : rawOccurred;

    if (occurredOn < retroCutoffDate) {
      skippedTooOld += 1;
      continue;
    }

    if (existingActivityIds.has(workout.externalId)) {
      skippedAlreadySynced += 1;
      continue;
    }

    const scored = scoreWorkout(workout);
    if (!scored.qualified) {
      skippedUnqualified += 1;
      continue;
    }

    existingActivityIds.add(workout.externalId);

    runningStreak = computeNextStreak(
      runningStreak,
      runningLastDate,
      occurredOn,
    );
    if (!runningLastDate || occurredOn > runningLastDate) {
      runningLastDate = occurredOn;
    }

    const streakBonusApplied = runningStreak >= 5;
    const rawGold = streakBonusApplied
      ? Math.round(scored.baseGold * 1.25)
      : scored.baseGold;

    const alreadyToday = dailyHevyXp.get(occurredOn) ?? 0;
    const remainingCap = Math.max(0, HEVY_DAILY_XP_CAP - alreadyToday);
    const xpAwarded = Math.min(scored.baseXp, remainingCap);

    let goldAwarded = rawGold;
    let reasoning = scored.summaryText;

    if (xpAwarded < scored.baseXp) {
      cappedCount += 1;
      const ratio = scored.baseXp > 0 ? xpAwarded / scored.baseXp : 0;
      goldAwarded = Math.round(rawGold * ratio);
      reasoning += ` Daily Hevy XP cap (${HEVY_DAILY_XP_CAP} XP/day) applied.`;
    }
    dailyHevyXp.set(occurredOn, alreadyToday + xpAwarded);

    let challengePts = 0;
    if (xpAwarded > 0 && activeChallenge) {
      if (activeTargetStats.includes(scored.primaryStat)) {
        challengePts = scored.challengePoints;
      } else if (
        scored.secondaryStat &&
        activeTargetStats.includes(scored.secondaryStat)
      ) {
        challengePts = Math.max(1, Math.round(scored.challengePoints * 0.5));
      }
    }

    if (xpAwarded > 0) {
      statGains[scored.primaryStat] += scored.primaryStatGain;
      if (scored.secondaryStat && scored.secondaryStatGain > 0) {
        statGains[scored.secondaryStat] += scored.secondaryStatGain;
      }
      const levelRes = applyXpAndLevelUp(runningLevel, runningXp, xpAwarded);
      runningLevel = levelRes.level;
      runningXp = levelRes.xp;

      if (runningHp < freshUser.max_hp && !recoveryDates.has(occurredOn)) {
        const healAmount = Math.min(5, freshUser.max_hp - runningHp);
        if (healAmount > 0) {
          runningHp += healAmount;
          totalHpRecovered += healAmount;
          recoveryDates.add(occurredOn);
          statements.push(
            db
              .prepare(
                `INSERT INTO hp_ledger (
                  id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
                ) VALUES (?, ?, ?, ?, 'training_recovery', ?, 0, ?)`,
              )
              .bind(
                crypto.randomUUID(),
                userId,
                occurredOn,
                healAmount,
                runningHp,
                nowIso,
              ),
          );
        }
      }
    }

    workoutsIngested += 1;
    totalSets += workout.workingSetsCount;
    totalVolumeKg += workout.volumeKg;
    runningGold += goldAwarded;
    totalXpAwarded += xpAwarded;
    totalGoldAwarded += goldAwarded;
    totalChallengePoints += challengePts;

    const rawMetricsJson = JSON.stringify({
      mode,
      difficulty: scored.difficulty,
      durationMin: workout.durationMin,
      exercisesCount: workout.exercisesCount,
      workingSetsCount: workout.workingSetsCount,
      totalSetsCount: workout.totalSetsCount,
      volumeKg: workout.volumeKg,
      distanceKm: workout.distanceKm,
      streakBonusApplied,
    });

    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO activities (
            id, user_id, source, external_id, occurred_on, title,
            primary_stat, secondary_stat, scoring_mode,
            xp_awarded, gold_awarded, challenge_points,
            ai_reasoning, raw_metrics_json, created_at
          ) VALUES (?, ?, 'hevy', ?, ?, ?, ?, ?, 'deterministic', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          userId,
          workout.externalId,
          occurredOn,
          workout.title,
          scored.primaryStat,
          scored.secondaryStat,
          xpAwarded,
          goldAwarded,
          challengePts,
          reasoning,
          rawMetricsJson,
          nowIso,
        ),
    );
  }

  if (activeChallenge && totalChallengePoints > 0) {
    statements.push(
      db
        .prepare(
          `INSERT INTO challenge_contributions (
            id, challenge_id, user_id, points, penalty_points, updated_at
          ) VALUES (?, ?, ?, ?, 0, ?)
          ON CONFLICT(challenge_id, user_id) DO UPDATE SET
            points = points + excluded.points,
            updated_at = excluded.updated_at`,
        )
        .bind(
          crypto.randomUUID(),
          activeChallenge.id,
          userId,
          totalChallengePoints,
          nowIso,
        ),
    );
  }

  const userChanged =
    runningLevel !== freshUser.level ||
    runningXp !== freshUser.xp ||
    runningGold !== freshUser.gold ||
    runningHp !== freshUser.hp ||
    runningStreak !== freshUser.streak_days ||
    Object.values(statGains).some((v) => v > 0);

  if (userChanged) {
    const setClauses = [
      "level = ?",
      "xp = ?",
      "gold = ?",
      "hp = ?",
      "streak_days = ?",
    ];
    const bindValues: unknown[] = [
      runningLevel,
      runningXp,
      runningGold,
      runningHp,
      runningStreak,
    ];

    for (const [stat, gain] of Object.entries(statGains) as Array<
      [CoreStat, number]
    >) {
      if (gain > 0) {
        const col = STAT_COLUMN_MAP[stat];
        setClauses.push(`${col} = ${col} + ?`);
        bindValues.push(gain);
      }
    }
    bindValues.push(userId);

    statements.push(
      db
        .prepare(`UPDATE users SET ${setClauses.join(", ")} WHERE id = ?`)
        .bind(...bindValues),
    );
  }

  const finishedAt = new Date().toISOString();
  const summary: HevySyncSummary = {
    provider: "hevy",
    mode,
    workoutsScanned: workouts.length,
    workoutsIngested,
    skippedAlreadySynced,
    skippedTooOld,
    skippedUnqualified,
    totalSets,
    totalVolumeKg,
    totalXpAwarded,
    totalGoldAwarded,
    totalChallengePoints,
    totalHpRecovered,
    cappedCount,
  };

  if (updateConnectionMeta) {
    statements.push(
      db
        .prepare(
          `UPDATE user_connections SET
            status = 'active',
            sync_cursor = ?,
            last_synced_at = ?,
            last_error = NULL
          WHERE user_id = ? AND provider = 'hevy'`,
        )
        .bind(finishedAt, finishedAt, userId),
    );
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO sync_runs (
          id, user_id, trigger_type, status, events_ingested, summary_json, started_at, finished_at
        ) VALUES (?, ?, ?, 'ok', ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        userId,
        triggerType,
        workoutsIngested,
        JSON.stringify(summary),
        startedAt,
        finishedAt,
      ),
  );

  await db.batch(statements);

  return {
    summary,
    levelAfter: runningLevel,
    xpAfter: runningXp,
    goldAfter: runningGold,
    hpAfter: runningHp,
    streakDaysAfter: runningStreak,
  };
}

export async function syncHevyForUser(
  db: D1Database,
  env: HevyEnv,
  userId: string,
  triggerType: "manual" | "cron",
): Promise<{
  summary: HevySyncSummary;
  levelAfter: number;
  xpAfter: number;
  goldAfter: number;
  hpAfter: number;
  streakDaysAfter: number;
}> {
  const startedAt = new Date().toISOString();

  const connRow = await db
    .prepare(
      "SELECT encrypted_secrets, config_json, status FROM user_connections WHERE user_id = ? AND provider = 'hevy'",
    )
    .bind(userId)
    .first<HevyConnRow>();

  if (!connRow || !connRow.encrypted_secrets) {
    throw new HevyApiError(
      400,
      "Save your Hevy Pro API key in BYOK Key Vault first (or import a free Hevy/Strong CSV).",
    );
  }

  if (!isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY)) {
    throw new HevyApiError(
      503,
      "APP_ENCRYPTION_KEY must be configured on Cloudflare to decrypt Hevy keys.",
    );
  }

  let apiKey = "";
  try {
    const secrets = await decryptJson<{ apiKey?: string }>(
      connRow.encrypted_secrets,
      env.APP_ENCRYPTION_KEY!,
    );
    apiKey = typeof secrets.apiKey === "string" ? secrets.apiKey.trim() : "";
  } catch {
    throw new HevyApiError(
      500,
      "Failed to decrypt your Hevy API key. Re-save it in BYOK Key Vault.",
    );
  }

  if (!apiKey) {
    throw new HevyApiError(
      400,
      "Stored Hevy API key is empty. Re-save it in BYOK Key Vault.",
    );
  }

  const apiBase = (
    env.HEVY_API_BASE?.trim() || "https://api.hevyapp.com"
  ).replace(/\/+$/, "");

  try {
    const normalizedWorkouts: NormalizedWorkout[] = [];

    for (let page = 1; page <= 3; page += 1) {
      const res = await fetch(
        `${apiBase}/v1/workouts?page=${page}&pageSize=10`,
        {
          method: "GET",
          headers: {
            "api-key": apiKey,
            Accept: "application/json",
          },
        },
      );

      if (!res.ok) {
        throw mapHevyHttpError(res.status);
      }

      const data = (await res.json()) as {
        page_count?: unknown;
        workouts?: unknown[];
      };

      const rawList = Array.isArray(data.workouts) ? data.workouts : [];
      if (rawList.length === 0) {
        break;
      }

      for (const item of rawList) {
        const normalized = normalizeHevyApiWorkout(item);
        if (normalized) {
          normalizedWorkouts.push(normalized);
        }
      }

      const pageCount = Number(data.page_count ?? 1);
      if (Number.isFinite(pageCount) && page >= pageCount) {
        break;
      }
    }

    return await ingestNormalizedWorkoutsForUser(
      db,
      userId,
      normalizedWorkouts,
      "api",
      triggerType,
      true,
      startedAt,
    );
  } catch (err) {
    const finishedAt = new Date().toISOString();
    const rawMsg =
      err instanceof Error ? err.message : "Hevy sync failed unexpectedly.";
    const safeMsg = rawMsg.slice(0, 320);

    try {
      await db.batch([
        db
          .prepare(
            "UPDATE user_connections SET last_error = ? WHERE user_id = ? AND provider = 'hevy'",
          )
          .bind(safeMsg, userId),
        db
          .prepare(
            `INSERT INTO sync_runs (
              id, user_id, trigger_type, status, events_ingested, summary_json, started_at, finished_at
            ) VALUES (?, ?, ?, 'error', 0, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            userId,
            triggerType,
            JSON.stringify({ provider: "hevy", mode: "api", error: safeMsg }),
            startedAt,
            finishedAt,
          ),
      ]);
    } catch {
      // Preserve primary error
    }

    if (err instanceof HevyApiError) {
      throw err;
    }
    throw new HevyApiError(502, `Hevy sync failed: ${safeMsg}`);
  }
}

export async function handleSyncHevy(
  request: Request,
  env: HevyEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  await ensureDatabaseSchema(env.DB);

  try {
    const result = await syncHevyForUser(env.DB, env, user.id, "manual");
    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    if (err instanceof HevyApiError) {
      return jsonResponse({ ok: false, error: err.message }, err.statusCode);
    }
    return jsonResponse(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Hevy sync failed.",
      },
      502,
    );
  }
}

export async function handleImportHevyCsv(
  request: Request,
  env: HevyEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  const rawText = await request.text();
  if (!rawText || !rawText.trim()) {
    return jsonResponse({ ok: false, error: "CSV payload is empty." }, 400);
  }
  if (rawText.length > 524_288) {
    return jsonResponse(
      { ok: false, error: "CSV payload exceeds 512 KiB limit." },
      400,
    );
  }

  await ensureDatabaseSchema(env.DB);

  const existingConn = await env.DB.prepare(
    "SELECT config_json FROM user_connections WHERE user_id = ? AND provider = 'hevy'",
  )
    .bind(user.id)
    .first<{ config_json: string }>();
  const existingCfg = parseJsonObject(existingConn?.config_json);
  let weightUnit: "kg" | "lb" = existingCfg.weightUnit === "lb" ? "lb" : "kg";

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  let csvText = rawText;

  if (contentType.includes("application/json")) {
    try {
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResponse(
          { ok: false, error: "Invalid JSON request body." },
          400,
        );
      }
      csvText = typeof parsed.csvText === "string" ? parsed.csvText : "";
      if (parsed.weightUnit === "lb" || parsed.weightUnit === "kg") {
        weightUnit = parsed.weightUnit;
      }
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400);
    }
  }

  if (!csvText.trim()) {
    return jsonResponse({ ok: false, error: "csvText cannot be empty." }, 400);
  }

  const workouts = parseHevyOrStrongCsv(csvText, weightUnit);
  if (workouts.length === 0) {
    return jsonResponse(
      {
        ok: false,
        error: "No valid Hevy or Strong workout rows found in CSV.",
      },
      400,
    );
  }

  const startedAt = new Date().toISOString();
  try {
    const result = await ingestNormalizedWorkoutsForUser(
      env.DB,
      user.id,
      workouts,
      "csv",
      "manual",
      false,
      startedAt,
    );
    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    if (err instanceof HevyApiError) {
      return jsonResponse({ ok: false, error: err.message }, err.statusCode);
    }
    return jsonResponse(
      {
        ok: false,
        error: err instanceof Error ? err.message : "CSV workout import failed.",
      },
      502,
    );
  }
}
