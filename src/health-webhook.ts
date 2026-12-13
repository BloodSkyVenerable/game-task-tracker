import { AuthEnv, getAuthenticatedUser } from "./auth";
import { constantTimeEqual, sha256Hex } from "./crypto";
import { ensureDatabaseSchema } from "./db";
import { parseHealthPayload, scoreHealthMetrics } from "./fitness-parser";
import {
  applyXpAndLevelUp,
  computeNextStreak,
  formatDateInTimeZone,
  isCoreStat,
  isValidDateString,
  CoreStat,
} from "./rpg";

export interface HealthIngestSummary {
  provider: "health_webhook";
  occurredOn: string;
  upgraded: boolean;
  idempotent: boolean;
  xpDelta: number;
  goldDelta: number;
  challengePointsDelta: number;
  hpRecovered: number;
  totalDayXp: number;
  totalDayGold: number;
  calories: number;
  proteinGrams: number;
  steps: number;
  sleepHours: number;
  targetHits: string[];
}

class HealthIngestError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "HealthIngestError";
    this.statusCode = statusCode;
  }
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

interface ExistingHealthActivityRow {
  id: string;
  xp_awarded: number;
  gold_awarded: number;
  challenge_points: number;
  raw_metrics_json: string | null;
}

interface ActiveChallengeRow {
  id: string;
  mode: string;
  target_stats_json: string;
}

interface HealthConnMatchRow {
  user_id: string;
  config_json: string;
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

function extractTargetsFromConfig(cfg: Record<string, unknown>): {
  calorieTarget: number | null;
  proteinTargetG: number | null;
} {
  const calorieTarget =
    typeof cfg.calorieTarget === "number" &&
    Number.isFinite(cfg.calorieTarget) &&
    cfg.calorieTarget > 0
      ? cfg.calorieTarget
      : null;
  const proteinTargetG =
    typeof cfg.proteinTargetG === "number" &&
    Number.isFinite(cfg.proteinTargetG) &&
    cfg.proteinTargetG > 0
      ? cfg.proteinTargetG
      : null;
  return { calorieTarget, proteinTargetG };
}

function extractBearerOrHeaderToken(request: Request): string {
  const authHeader = request.headers.get("Authorization") || "";
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch && bearerMatch[1].trim()) {
    return bearerMatch[1].trim();
  }
  const altHeader = request.headers.get("X-Webhook-Token") || "";
  return altHeader.trim();
}

export async function ingestHealthPayloadForUser(
  db: D1Database,
  userId: string,
  body: Record<string, unknown>,
  targets: { calorieTarget: number | null; proteinTargetG: number | null },
  triggerType: "webhook" | "manual",
  updateConnectionMeta: boolean,
): Promise<{
  summary: HealthIngestSummary;
  levelAfter: number;
  xpAfter: number;
  goldAfter: number;
  hpAfter: number;
  streakDaysAfter: number;
}> {
  const startedAt = new Date().toISOString();
  const metrics = parseHealthPayload(body);
  const scored = scoreHealthMetrics(metrics, targets);

  if (!scored.qualified) {
    throw new HealthIngestError(
      400,
      "Provide at least calories (>=200), protein (>=15g), steps (>=3000), or sleep (>=4h).",
    );
  }

  const freshUser = await db
    .prepare(
      "SELECT id, party_id, timezone, level, xp, gold, hp, max_hp, streak_days FROM users WHERE id = ?",
    )
    .bind(userId)
    .first<FreshUserRow>();

  if (!freshUser) {
    throw new HealthIngestError(404, "User account not found.");
  }

  const nowIso = new Date().toISOString();
  const todayStr = formatDateInTimeZone(new Date(), freshUser.timezone);

  if (metrics.dateStr && !isValidDateString(metrics.dateStr)) {
    throw new HealthIngestError(400, "Invalid date format (expected YYYY-MM-DD).");
  }

  const occurredOn = metrics.dateStr
    ? metrics.dateStr > todayStr
      ? todayStr
      : metrics.dateStr
    : todayStr;
  const externalId = `health:${occurredOn}`;

  const existingRow = await db
    .prepare(
      `SELECT id, xp_awarded, gold_awarded, challenge_points, raw_metrics_json
       FROM activities
       WHERE user_id = ? AND source = 'health_webhook' AND external_id = ?
       LIMIT 1`,
    )
    .bind(userId, externalId)
    .first<ExistingHealthActivityRow>();

  const prevMetrics = parseJsonObject(existingRow?.raw_metrics_json);
  const prevXp = existingRow?.xp_awarded ?? 0;
  const prevGold = existingRow?.gold_awarded ?? 0;
  const prevChallengePts = existingRow?.challenge_points ?? 0;
  const prevVitGain =
    typeof prevMetrics.vitGainAwarded === "number"
      ? prevMetrics.vitGainAwarded
      : 0;
  const prevEndGain =
    typeof prevMetrics.endGainAwarded === "number"
      ? prevMetrics.endGainAwarded
      : 0;

  let nextStreak = freshUser.streak_days;
  if (!existingRow) {
    const lastAct = await db
      .prepare(
        "SELECT MAX(occurred_on) AS last_date FROM activities WHERE user_id = ?",
      )
      .bind(userId)
      .first<{ last_date: string | null }>();
    nextStreak = computeNextStreak(
      freshUser.streak_days,
      lastAct?.last_date ?? null,
      occurredOn,
    );
  }

  const streakBonusApplied = nextStreak >= 5;
  const targetGold = streakBonusApplied
    ? Math.round(scored.baseGold * 1.25)
    : scored.baseGold;

  let activeChallenge: ActiveChallengeRow | null = null;
  let targetChallengePts = 0;
  if (freshUser.party_id) {
    activeChallenge = await db
      .prepare(
        "SELECT id, mode, target_stats_json FROM weekly_challenges WHERE party_id = ? AND status = 'active' LIMIT 1",
      )
      .bind(freshUser.party_id)
      .first<ActiveChallengeRow>();

    if (activeChallenge) {
      const targetStats = parseTargetStats(activeChallenge.target_stats_json);
      if (targetStats.includes(scored.primaryStat)) {
        targetChallengePts = scored.challengePoints;
      } else if (
        scored.secondaryStat &&
        targetStats.includes(scored.secondaryStat)
      ) {
        targetChallengePts = Math.max(
          1,
          Math.round(scored.challengePoints * 0.5),
        );
      }
    }
  }

  const targetXp = scored.baseXp;
  const xpDelta = Math.max(0, targetXp - prevXp);
  const goldDelta = Math.max(0, targetGold - prevGold);
  const challengePointsDelta = Math.max(
    0,
    targetChallengePts - prevChallengePts,
  );
  const vitGainDelta = Math.max(0, scored.primaryStatGain - prevVitGain);
  const endGainDelta = Math.max(0, scored.secondaryStatGain - prevEndGain);

  const finalXp = Math.max(prevXp, targetXp);
  const finalGold = Math.max(prevGold, targetGold);
  const finalChallengePts = Math.max(prevChallengePts, targetChallengePts);
  const finalVitGain = Math.max(prevVitGain, scored.primaryStatGain);
  const finalEndGain = Math.max(prevEndGain, scored.secondaryStatGain);

  let hpRecovered = 0;
  let hpAfter = freshUser.hp;
  if (scored.vitRecoveryEligible && freshUser.hp < freshUser.max_hp) {
    const existingRec = await db
      .prepare(
        "SELECT 1 AS hit FROM hp_ledger WHERE user_id = ? AND event_date = ? AND reason = 'vit_recovery' LIMIT 1",
      )
      .bind(userId, occurredOn)
      .first<{ hit: number }>();

    if (!existingRec) {
      hpRecovered = Math.min(10, freshUser.max_hp - freshUser.hp);
      hpAfter = freshUser.hp + hpRecovered;
    }
  }

  const levelRes = applyXpAndLevelUp(freshUser.level, freshUser.xp, xpDelta);
  const runningLevel = xpDelta > 0 ? levelRes.level : freshUser.level;
  const runningXp = xpDelta > 0 ? levelRes.xp : freshUser.xp;
  const runningGold = freshUser.gold + goldDelta;

  const anyDelta =
    xpDelta > 0 ||
    goldDelta > 0 ||
    challengePointsDelta > 0 ||
    vitGainDelta > 0 ||
    endGainDelta > 0 ||
    hpRecovered > 0;

  const upgraded = Boolean(existingRow && anyDelta);
  const idempotent = Boolean(existingRow && !anyDelta);

  const rawMetricsJson = JSON.stringify({
    calories: metrics.calories,
    proteinGrams: metrics.proteinGrams,
    carbsGrams: metrics.carbsGrams,
    fatGrams: metrics.fatGrams,
    steps: metrics.steps,
    sleepHours: metrics.sleepHours,
    waterLiters: metrics.waterLiters,
    targetHits: scored.targetHits,
    difficulty: scored.difficulty,
    vitGainAwarded: finalVitGain,
    endGainAwarded: finalEndGain,
    streakBonusApplied,
  });

  const title = `Health & Nutrition (${occurredOn})`;
  const statements: D1PreparedStatement[] = [];

  if (existingRow) {
    if (
      upgraded ||
      rawMetricsJson !== existingRow.raw_metrics_json
    ) {
      statements.push(
        db
          .prepare(
            `UPDATE activities SET
              primary_stat = ?,
              secondary_stat = ?,
              xp_awarded = ?,
              gold_awarded = ?,
              challenge_points = ?,
              ai_reasoning = ?,
              raw_metrics_json = ?
            WHERE id = ?`,
          )
          .bind(
            scored.primaryStat,
            scored.secondaryStat,
            finalXp,
            finalGold,
            finalChallengePts,
            scored.summaryText,
            rawMetricsJson,
            existingRow.id,
          ),
      );
    }
  } else {
    statements.push(
      db
        .prepare(
          `INSERT INTO activities (
            id, user_id, source, external_id, occurred_on, title,
            primary_stat, secondary_stat, scoring_mode,
            xp_awarded, gold_awarded, challenge_points,
            ai_reasoning, raw_metrics_json, created_at
          ) VALUES (?, ?, 'health_webhook', ?, ?, ?, ?, ?, 'deterministic', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          userId,
          externalId,
          occurredOn,
          title,
          scored.primaryStat,
          scored.secondaryStat,
          finalXp,
          finalGold,
          finalChallengePts,
          scored.summaryText,
          rawMetricsJson,
          nowIso,
        ),
    );
  }

  if (
    runningLevel !== freshUser.level ||
    runningXp !== freshUser.xp ||
    runningGold !== freshUser.gold ||
    hpAfter !== freshUser.hp ||
    nextStreak !== freshUser.streak_days ||
    vitGainDelta > 0 ||
    endGainDelta > 0
  ) {
    statements.push(
      db
        .prepare(
          `UPDATE users SET
            level = ?,
            xp = ?,
            gold = ?,
            hp = ?,
            streak_days = ?,
            stat_vit = stat_vit + ?,
            stat_end = stat_end + ?
          WHERE id = ?`,
        )
        .bind(
          runningLevel,
          runningXp,
          runningGold,
          hpAfter,
          nextStreak,
          vitGainDelta,
          endGainDelta,
          userId,
        ),
    );
  }

  if (activeChallenge && challengePointsDelta > 0) {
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
          challengePointsDelta,
          nowIso,
        ),
    );
  }

  if (hpRecovered > 0) {
    statements.push(
      db
        .prepare(
          `INSERT INTO hp_ledger (
            id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
          ) VALUES (?, ?, ?, ?, 'vit_recovery', ?, 0, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          userId,
          occurredOn,
          hpRecovered,
          hpAfter,
          nowIso,
        ),
    );
  }

  const finishedAt = new Date().toISOString();
  const summary: HealthIngestSummary = {
    provider: "health_webhook",
    occurredOn,
    upgraded,
    idempotent,
    xpDelta,
    goldDelta,
    challengePointsDelta,
    hpRecovered,
    totalDayXp: finalXp,
    totalDayGold: finalGold,
    calories: metrics.calories,
    proteinGrams: metrics.proteinGrams,
    steps: metrics.steps,
    sleepHours: metrics.sleepHours,
    targetHits: scored.targetHits,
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
          WHERE user_id = ? AND provider = 'health_webhook'`,
        )
        .bind(finishedAt, finishedAt, userId),
    );
  }

  const eventsIngested = !existingRow || xpDelta > 0 ? 1 : 0;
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
        eventsIngested,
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
    hpAfter,
    streakDaysAfter: nextStreak,
  };
}

export async function handleHealthWebhook(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const rawToken = extractBearerOrHeaderToken(request);
  if (!rawToken) {
    return jsonResponse(
      { ok: false, error: "Missing Authorization: Bearer <token> header." },
      401,
    );
  }

  await ensureDatabaseSchema(env.DB);
  const incomingHash = await sha256Hex(rawToken);

  const candidatesRes = await env.DB.prepare(
    `SELECT user_id, config_json
     FROM user_connections
     WHERE provider = 'health_webhook'
       AND status = 'active'
       AND encrypted_secrets != ''`,
  ).all<HealthConnMatchRow>();

  let matchedUserId: string | null = null;
  let matchedConfig: Record<string, unknown> = {};

  for (const row of candidatesRes.results ?? []) {
    const cfg = parseJsonObject(row.config_json);
    const storedHash =
      typeof cfg.tokenHash === "string" ? cfg.tokenHash.trim() : "";
    if (storedHash && constantTimeEqual(storedHash, incomingHash)) {
      matchedUserId = row.user_id;
      matchedConfig = cfg;
      break;
    }
  }

  if (!matchedUserId) {
    return jsonResponse(
      { ok: false, error: "Invalid or revoked health webhook token." },
      401,
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse({ ok: false, error: "Expected JSON object body." }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400);
  }

  const targets = extractTargetsFromConfig(matchedConfig);

  try {
    const result = await ingestHealthPayloadForUser(
      env.DB,
      matchedUserId,
      body,
      targets,
      "webhook",
      true,
    );
    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    if (err instanceof HealthIngestError) {
      return jsonResponse({ ok: false, error: err.message }, err.statusCode);
    }
    return jsonResponse(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Health webhook ingest failed.",
      },
      502,
    );
  }
}

export async function handleManualHealthLog(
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

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse({ ok: false, error: "Expected JSON object body." }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400);
  }

  await ensureDatabaseSchema(env.DB);

  const connRow = await env.DB.prepare(
    "SELECT config_json FROM user_connections WHERE user_id = ? AND provider = 'health_webhook'",
  )
    .bind(user.id)
    .first<{ config_json: string }>();

  const targets = extractTargetsFromConfig(parseJsonObject(connRow?.config_json));

  try {
    const result = await ingestHealthPayloadForUser(
      env.DB,
      user.id,
      body,
      targets,
      "manual",
      Boolean(connRow),
    );
    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    if (err instanceof HealthIngestError) {
      return jsonResponse({ ok: false, error: err.message }, err.statusCode);
    }
    return jsonResponse(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Daily health log failed.",
      },
      502,
    );
  }
}
