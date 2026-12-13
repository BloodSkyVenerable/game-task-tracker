import {
  AI_JUDGE_DAILY_XP_CAP,
  AiDailyChronicle,
  AiQuestVerdict,
  buildDailyRecapPrompts,
  buildQuestJudgePrompts,
  normalizeAiDailyChronicle,
  normalizeAiQuestVerdict,
  stripGeminiModelPrefix,
} from "./ai-judge-parser";
import { AuthEnv, getAuthenticatedUser } from "./auth";
import { AI_PRESETS, AiPreset } from "./connections";
import { decryptJson, isEncryptionKeyConfigured } from "./crypto";
import { ensureDatabaseSchema } from "./db";
import {
  applyXpAndLevelUp,
  calculateQuestRewards,
  computeNextStreak,
  CoreStat,
  formatDateInTimeZone,
  isCoreStat,
  isValidDateString,
  STAT_COLUMN_MAP,
} from "./rpg";

export interface AiJudgeEnv extends AuthEnv {
  AI_TEST_BASE_URL?: string;
}

export class AiJudgeError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "AiJudgeError";
    this.statusCode = statusCode;
  }
}

interface AiConnectionRow {
  encrypted_secrets: string;
  config_json: string;
  status: string;
}

interface LoadedAiConfig {
  preset: AiPreset;
  model: string;
  baseUrl: string;
  apiKey: string;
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
  title: string;
  mode: string;
  target_stats_json: string;
  target_points: number;
}

interface RecentActivityRow {
  display_name: string;
  source: string;
  title: string;
  primary_stat: string;
  xp_awarded: number;
  occurred_on: string;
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

function mapAiHttpError(
  status: number,
  preset: AiPreset,
  model: string,
): AiJudgeError {
  if (status === 401 || status === 403) {
    return new AiJudgeError(
      401,
      `Your ${preset} API key was rejected (HTTP ${status}). Check your key in BYOK Key Vault.`,
    );
  }
  if (status === 402) {
    return new AiJudgeError(
      402,
      `Your ${preset} account returned HTTP 402 (credits/billing required). Switch to a free-tier model or add credits.`,
    );
  }
  if (status === 404) {
    return new AiJudgeError(
      400,
      `Model "${model}" or endpoint was not found on ${preset} (HTTP 404). Verify the Model ID in BYOK Key Vault.`,
    );
  }
  if (status === 429) {
    return new AiJudgeError(
      429,
      `${preset} rate limit or quota exceeded (HTTP 429). Wait a moment or try Flash-Lite.`,
    );
  }
  return new AiJudgeError(
    502,
    `${preset} returned HTTP ${status} while evaluating quest.`,
  );
}

async function loadUserAiConfig(
  db: D1Database,
  env: AiJudgeEnv,
  userId: string,
): Promise<LoadedAiConfig> {
  const row = await db
    .prepare(
      "SELECT encrypted_secrets, config_json, status FROM user_connections WHERE user_id = ? AND provider = 'ai_provider'",
    )
    .bind(userId)
    .first<AiConnectionRow>();

  if (!row) {
    throw new AiJudgeError(
      400,
      "Configure your AI Quest Judge API key in BYOK Key Vault first.",
    );
  }

  const cfg = parseJsonObject(row.config_json);
  const rawPreset =
    typeof cfg.preset === "string" ? cfg.preset.trim() : "google_ai_studio";
  if (!(AI_PRESETS as readonly string[]).includes(rawPreset)) {
    throw new AiJudgeError(
      400,
      "Saved AI provider preset is invalid. Re-save in BYOK Key Vault.",
    );
  }
  const preset = rawPreset as AiPreset;

  const model = typeof cfg.model === "string" ? cfg.model.trim() : "";
  if (!model) {
    throw new AiJudgeError(
      400,
      "AI Model ID is empty. Re-save it in BYOK Key Vault.",
    );
  }
  const baseUrl = typeof cfg.baseUrl === "string" ? cfg.baseUrl.trim() : "";

  let apiKey = "";
  if (row.encrypted_secrets) {
    if (!isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY)) {
      throw new AiJudgeError(
        503,
        "APP_ENCRYPTION_KEY must be configured on Cloudflare to decrypt AI keys.",
      );
    }
    try {
      const secrets = await decryptJson<{ apiKey?: string }>(
        row.encrypted_secrets,
        env.APP_ENCRYPTION_KEY!,
      );
      apiKey = typeof secrets.apiKey === "string" ? secrets.apiKey.trim() : "";
    } catch {
      throw new AiJudgeError(
        500,
        "Failed to decrypt your AI API key. Re-save it in BYOK Key Vault.",
      );
    }
  }

  if (!apiKey && preset !== "ollama") {
    throw new AiJudgeError(
      400,
      "AI API key is missing. Paste your API key in BYOK Key Vault.",
    );
  }

  return { preset, model, baseUrl, apiKey };
}

async function callByokAiJson(
  config: LoadedAiConfig,
  env: AiJudgeEnv,
  systemPrompt: string,
  userPrompt: string,
): Promise<{ rawText: string; latencyMs: number }> {
  const testBase = env.AI_TEST_BASE_URL?.trim().replace(/\/+$/, "") || "";
  const startMs = Date.now();

  if (config.preset === "google_ai_studio") {
    const base = (
      testBase ||
      config.baseUrl ||
      "https://generativelanguage.googleapis.com"
    ).replace(/\/+$/, "");
    const cleanModel = stripGeminiModelPrefix(config.model);
    const url = `${base}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": config.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            maxOutputTokens: 900,
          },
        }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new AiJudgeError(
        504,
        "Timed out or failed connecting to Google AI Studio (Gemini API).",
      );
    }

    if (!res.ok) {
      throw mapAiHttpError(res.status, config.preset, cleanModel);
    }

    const payload = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: unknown }> };
      }>;
    };
    const parts = payload.candidates?.[0]?.content?.parts ?? [];
    const rawText = parts
      .map((p) => (typeof p.text === "string" ? p.text : ""))
      .join("")
      .trim();

    if (!rawText) {
      throw new AiJudgeError(
        502,
        "Google AI Studio returned an empty candidate response.",
      );
    }
    return { rawText, latencyMs: Date.now() - startMs };
  }

  if (config.preset === "anthropic") {
    const base = (
      testBase ||
      config.baseUrl ||
      "https://api.anthropic.com"
    ).replace(/\/+$/, "");
    const url = `${base}/v1/messages`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": config.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: 900,
          system: systemPrompt,
          messages: [{ role: "user", content: userPrompt }],
        }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new AiJudgeError(
        504,
        "Timed out or failed connecting to Anthropic API.",
      );
    }

    if (!res.ok) {
      throw mapAiHttpError(res.status, config.preset, config.model);
    }

    const payload = (await res.json()) as {
      content?: Array<{ type?: unknown; text?: unknown }>;
    };
    const rawText = (payload.content ?? [])
      .filter((blk) => blk.type === "text" && typeof blk.text === "string")
      .map((blk) => String(blk.text))
      .join("")
      .trim();

    if (!rawText) {
      throw new AiJudgeError(
        502,
        "Anthropic API returned an empty message response.",
      );
    }
    return { rawText, latencyMs: Date.now() - startMs };
  }

  // OpenAI-compatible presets: openai, openrouter, groq, ollama
  let base = testBase || config.baseUrl;
  if (!base) {
    if (config.preset === "openai") base = "https://api.openai.com/v1";
    else if (config.preset === "openrouter")
      base = "https://openrouter.ai/api/v1";
    else if (config.preset === "groq") base = "https://api.groq.com/openai/v1";
    else {
      throw new AiJudgeError(
        400,
        "Set your Ollama Base URL in BYOK Key Vault before using Ollama.",
      );
    }
  }
  const normalizedBase = base.replace(/\/+$/, "");
  const url = normalizedBase.endsWith("/chat/completions")
    ? normalizedBase
    : `${normalizedBase}/chat/completions`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  const reqBody: Record<string, unknown> = {
    model: config.model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    max_tokens: 900,
  };
  if (config.preset !== "ollama") {
    reqBody.response_format = { type: "json_object" };
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(reqBody),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new AiJudgeError(
      504,
      `Timed out or failed connecting to ${config.preset} endpoint.`,
    );
  }

  if (!res.ok) {
    throw mapAiHttpError(res.status, config.preset, config.model);
  }

  const payload = (await res.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  const rawText = typeof content === "string" ? content.trim() : "";

  if (!rawText) {
    throw new AiJudgeError(
      502,
      `${config.preset} returned an empty completion response.`,
    );
  }

  return { rawText, latencyMs: Date.now() - startMs };
}

async function recordAiConnectionError(
  db: D1Database,
  userId: string,
  action: string,
  safeMsg: string,
  startedAt: string,
): Promise<void> {
  const finishedAt = new Date().toISOString();
  const truncated = safeMsg.slice(0, 320);
  try {
    await db.batch([
      db
        .prepare(
          "UPDATE user_connections SET last_error = ? WHERE user_id = ? AND provider = 'ai_provider'",
        )
        .bind(truncated, userId),
      db
        .prepare(
          `INSERT INTO sync_runs (
            id, user_id, trigger_type, status, events_ingested, summary_json, started_at, finished_at
          ) VALUES (?, ?, 'manual', 'error', 0, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          userId,
          JSON.stringify({ provider: "ai_judge", action, error: truncated }),
          startedAt,
          finishedAt,
        ),
    ]);
  } catch {
    // Do not mask primary error
  }
}

export async function handleTestAiJudge(
  request: Request,
  env: AiJudgeEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  await ensureDatabaseSchema(env.DB);
  const startedAt = new Date().toISOString();

  try {
    const config = await loadUserAiConfig(env.DB, env, user.id);
    const { systemPrompt, userPrompt } = buildQuestJudgePrompts({
      title: "Completed 45-minute algorithms practice solving 3 graph DP problems",
      details: "Wrote bottom-up recurrence transitions and verified complexity.",
      timezone: user.timezone,
    });

    const { rawText, latencyMs } = await callByokAiJson(
      config,
      env,
      systemPrompt,
      userPrompt,
    );
    const sampleVerdict = normalizeAiQuestVerdict(rawText);
    const finishedAt = new Date().toISOString();

    await env.DB.batch([
      env.DB.prepare(
        `UPDATE user_connections SET
          status = 'active',
          last_synced_at = ?,
          last_error = NULL
        WHERE user_id = ? AND provider = 'ai_provider'`,
      ).bind(finishedAt, user.id),
      env.DB.prepare(
        `INSERT INTO sync_runs (
          id, user_id, trigger_type, status, events_ingested, summary_json, started_at, finished_at
        ) VALUES (?, ?, 'manual', 'ok', 0, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        user.id,
        JSON.stringify({
          provider: "ai_judge",
          action: "test",
          preset: config.preset,
          model: config.model,
          latencyMs,
        }),
        startedAt,
        finishedAt,
      ),
    ]);

    return jsonResponse({
      ok: true,
      preset: config.preset,
      model: config.model,
      latencyMs,
      sampleVerdict,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "AI Quest Judge test failed.";
    await recordAiConnectionError(env.DB, user.id, "test", msg, startedAt);
    if (err instanceof AiJudgeError) {
      return jsonResponse({ ok: false, error: err.message }, err.statusCode);
    }
    return jsonResponse({ ok: false, error: msg.slice(0, 280) }, 502);
  }
}

export async function handleAiEvaluateQuest(
  request: Request,
  env: AiJudgeEnv,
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

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length < 2 || title.length > 140) {
    return jsonResponse(
      { ok: false, error: "Quest title must be between 2 and 140 characters." },
      400,
    );
  }

  const details =
    typeof body.details === "string" ? body.details.trim().slice(0, 1000) : "";
  const dryRun = body.dryRun === true;

  let requestedDate: string | null = null;
  if (typeof body.occurredOn === "string" && body.occurredOn.trim()) {
    const cleanDate = body.occurredOn.trim();
    if (!isValidDateString(cleanDate)) {
      return jsonResponse(
        { ok: false, error: "occurredOn must be YYYY-MM-DD." },
        400,
      );
    }
    requestedDate = cleanDate;
  }

  await ensureDatabaseSchema(env.DB);
  const startedAt = new Date().toISOString();

  let config: LoadedAiConfig;
  let verdict: AiQuestVerdict;
  let latencyMs = 0;

  try {
    config = await loadUserAiConfig(env.DB, env, user.id);
    const { systemPrompt, userPrompt } = buildQuestJudgePrompts({
      title,
      details,
      timezone: user.timezone,
    });
    const callRes = await callByokAiJson(config, env, systemPrompt, userPrompt);
    latencyMs = callRes.latencyMs;
    verdict = normalizeAiQuestVerdict(callRes.rawText);
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "AI Quest evaluation failed.";
    await recordAiConnectionError(
      env.DB,
      user.id,
      "evaluate_quest",
      msg,
      startedAt,
    );
    if (err instanceof AiJudgeError) {
      return jsonResponse({ ok: false, error: err.message }, err.statusCode);
    }
    return jsonResponse({ ok: false, error: msg.slice(0, 280) }, 502);
  }

  if (dryRun) {
    const preview = verdict.accepted
      ? calculateQuestRewards(
          verdict.difficulty,
          user.streakDays,
          Boolean(verdict.secondaryStat),
        )
      : null;

    return jsonResponse({
      ok: true,
      dryRun: true,
      accepted: verdict.accepted,
      preset: config.preset,
      model: config.model,
      latencyMs,
      verdict,
      rewardPreview: preview,
    });
  }

  const nowIso = new Date().toISOString();

  if (!verdict.accepted) {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE user_connections SET
          status = 'active',
          last_synced_at = ?,
          last_error = NULL
        WHERE user_id = ? AND provider = 'ai_provider'`,
      ).bind(nowIso, user.id),
      env.DB.prepare(
        `INSERT INTO sync_runs (
          id, user_id, trigger_type, status, events_ingested, summary_json, started_at, finished_at
        ) VALUES (?, ?, 'manual', 'ok', 0, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        user.id,
        JSON.stringify({
          provider: "ai_judge",
          action: "evaluate_rejected",
          preset: config.preset,
          model: config.model,
          latencyMs,
          reasoning: verdict.reasoning,
        }),
        startedAt,
        nowIso,
      ),
    ]);

    return jsonResponse({
      ok: true,
      accepted: false,
      preset: config.preset,
      model: config.model,
      latencyMs,
      verdict,
      activity: null,
      progression: null,
    });
  }

  const freshUser = await env.DB.prepare(
    "SELECT id, party_id, timezone, level, xp, gold, hp, max_hp, streak_days FROM users WHERE id = ?",
  )
    .bind(user.id)
    .first<FreshUserRow>();

  if (!freshUser) {
    return jsonResponse({ ok: false, error: "User account not found." }, 404);
  }

  const todayStr = formatDateInTimeZone(new Date(), freshUser.timezone);
  const occurredOn = requestedDate
    ? requestedDate > todayStr
      ? todayStr
      : requestedDate
    : todayStr;

  const lastActRow = await env.DB.prepare(
    "SELECT MAX(occurred_on) AS last_date FROM activities WHERE user_id = ?",
  )
    .bind(user.id)
    .first<{ last_date: string | null }>();
  const nextStreak = computeNextStreak(
    freshUser.streak_days,
    lastActRow?.last_date ?? null,
    occurredOn,
  );

  const baseRewards = calculateQuestRewards(
    verdict.difficulty,
    nextStreak,
    Boolean(verdict.secondaryStat),
  );

  const aiDailyRes = await env.DB.prepare(
    "SELECT COALESCE(SUM(xp_awarded), 0) AS total_xp FROM activities WHERE user_id = ? AND occurred_on = ? AND scoring_mode = 'ai_evaluated'",
  )
    .bind(user.id, occurredOn)
    .first<{ total_xp: number }>();

  const alreadyAiToday = aiDailyRes?.total_xp ?? 0;
  const remainingCap = Math.max(0, AI_JUDGE_DAILY_XP_CAP - alreadyAiToday);
  const xpAwarded = Math.min(baseRewards.xpAwarded, remainingCap);
  const capped = xpAwarded < baseRewards.xpAwarded;

  let goldAwarded = baseRewards.goldAwarded;
  let reasoningText = verdict.reasoning;
  if (capped) {
    const ratio =
      baseRewards.xpAwarded > 0 ? xpAwarded / baseRewards.xpAwarded : 0;
    goldAwarded = Math.round(baseRewards.goldAwarded * ratio);
    reasoningText += ` Daily AI Judge XP cap (${AI_JUDGE_DAILY_XP_CAP} XP/day) applied.`;
  }

  let activeChallengeId: string | null = null;
  let challengePoints = 0;
  if (xpAwarded > 0 && freshUser.party_id) {
    const activeChallenge = await env.DB.prepare(
      "SELECT id, title, mode, target_stats_json, target_points FROM weekly_challenges WHERE party_id = ? AND status = 'active' LIMIT 1",
    )
      .bind(freshUser.party_id)
      .first<ActiveChallengeRow>();

    if (activeChallenge) {
      activeChallengeId = activeChallenge.id;
      const targetStats = parseTargetStats(activeChallenge.target_stats_json);
      if (targetStats.includes(verdict.primaryStat)) {
        challengePoints = baseRewards.challengePoints;
      } else if (
        verdict.secondaryStat &&
        targetStats.includes(verdict.secondaryStat)
      ) {
        challengePoints = Math.max(
          1,
          Math.round(baseRewards.challengePoints * 0.5),
        );
      }
    }
  }

  let hpRecovered = 0;
  let hpAfter = freshUser.hp;
  let recoveryReason: string | null = null;
  if (
    xpAwarded > 0 &&
    verdict.difficulty !== "trivial" &&
    freshUser.hp < freshUser.max_hp
  ) {
    let candidateReason: string | null = null;
    let candidateAmount = 0;
    if (verdict.primaryStat === "VIT") {
      candidateReason = "vit_recovery";
      candidateAmount = 10;
    } else if (
      verdict.primaryStat === "STR" ||
      verdict.primaryStat === "END"
    ) {
      candidateReason = "training_recovery";
      candidateAmount = 5;
    }

    if (candidateReason) {
      const existingRec = await env.DB.prepare(
        "SELECT 1 AS hit FROM hp_ledger WHERE user_id = ? AND event_date = ? AND reason = ? LIMIT 1",
      )
        .bind(user.id, occurredOn, candidateReason)
        .first<{ hit: number }>();
      if (!existingRec) {
        hpAfter = Math.min(freshUser.max_hp, freshUser.hp + candidateAmount);
        hpRecovered = hpAfter - freshUser.hp;
        recoveryReason = candidateReason;
      }
    }
  }

  const levelRes = applyXpAndLevelUp(freshUser.level, freshUser.xp, xpAwarded);
  const runningLevel = xpAwarded > 0 ? levelRes.level : freshUser.level;
  const runningXp = xpAwarded > 0 ? levelRes.xp : freshUser.xp;
  const primaryGain = xpAwarded > 0 ? baseRewards.primaryStatGain : 0;
  const secondaryGain =
    xpAwarded > 0 && verdict.secondaryStat ? baseRewards.secondaryStatGain : 0;

  const activityId = crypto.randomUUID();
  const externalId = `ai:${crypto.randomUUID()}`;
  const rawMetricsJson = JSON.stringify({
    difficulty: verdict.difficulty,
    aiPreset: config.preset,
    aiModel: config.model,
    rpgFlavor: verdict.rpgFlavor,
    details,
    streakBonusApplied: baseRewards.streakBonusApplied,
    capped,
  });

  const primaryCol = STAT_COLUMN_MAP[verdict.primaryStat];
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO activities (
        id, user_id, source, external_id, occurred_on, title,
        primary_stat, secondary_stat, scoring_mode,
        xp_awarded, gold_awarded, challenge_points,
        ai_reasoning, raw_metrics_json, created_at
      ) VALUES (?, ?, 'manual', ?, ?, ?, ?, ?, 'ai_evaluated', ?, ?, ?, ?, ?, ?)`,
    ).bind(
      activityId,
      user.id,
      externalId,
      occurredOn,
      title.slice(0, 120),
      verdict.primaryStat,
      verdict.secondaryStat,
      xpAwarded,
      goldAwarded,
      challengePoints,
      reasoningText,
      rawMetricsJson,
      nowIso,
    ),
  ];

  if (verdict.secondaryStat && secondaryGain > 0) {
    const secondaryCol = STAT_COLUMN_MAP[verdict.secondaryStat];
    statements.push(
      env.DB.prepare(
        `UPDATE users SET
          level = ?, xp = ?, gold = gold + ?, hp = ?, streak_days = ?,
          ${primaryCol} = ${primaryCol} + ?,
          ${secondaryCol} = ${secondaryCol} + ?
        WHERE id = ?`,
      ).bind(
        runningLevel,
        runningXp,
        goldAwarded,
        hpAfter,
        nextStreak,
        primaryGain,
        secondaryGain,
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
        runningLevel,
        runningXp,
        goldAwarded,
        hpAfter,
        nextStreak,
        primaryGain,
        user.id,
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
      ).bind(
        crypto.randomUUID(),
        activeChallengeId,
        user.id,
        challengePoints,
        nowIso,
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

  statements.push(
    env.DB.prepare(
      `UPDATE user_connections SET
        status = 'active',
        last_synced_at = ?,
        last_error = NULL
      WHERE user_id = ? AND provider = 'ai_provider'`,
    ).bind(nowIso, user.id),
    env.DB.prepare(
      `INSERT INTO sync_runs (
        id, user_id, trigger_type, status, events_ingested, summary_json, started_at, finished_at
      ) VALUES (?, ?, 'manual', 'ok', 1, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      user.id,
      JSON.stringify({
        provider: "ai_judge",
        action: "evaluate_quest",
        preset: config.preset,
        model: config.model,
        latencyMs,
        xpAwarded,
        goldAwarded,
        capped,
      }),
      startedAt,
      nowIso,
    ),
  );

  await env.DB.batch(statements);

  return jsonResponse(
    {
      ok: true,
      accepted: true,
      preset: config.preset,
      model: config.model,
      latencyMs,
      verdict,
      capped,
      activity: {
        id: activityId,
        occurredOn,
        title: title.slice(0, 120),
        primaryStat: verdict.primaryStat,
        secondaryStat: verdict.secondaryStat,
        difficulty: verdict.difficulty,
        scoringMode: "ai_evaluated",
        xpAwarded,
        goldAwarded,
        challengePoints,
        reasoning: reasoningText,
      },
      progression: {
        level: runningLevel,
        xp: runningXp,
        gold: freshUser.gold + goldAwarded,
        hp: hpAfter,
        streakDays: nextStreak,
        xpAwarded,
        goldAwarded,
        primaryStat: verdict.primaryStat,
        primaryStatGain: primaryGain,
        secondaryStat: verdict.secondaryStat,
        secondaryStatGain: secondaryGain,
        challengePoints,
        hpRecovered,
        levelsGained: xpAwarded > 0 ? levelRes.levelsGained : 0,
      },
    },
    201,
  );
}

export async function handleAiDailyRecap(
  request: Request,
  env: AiJudgeEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  await ensureDatabaseSchema(env.DB);
  const startedAt = new Date().toISOString();

  try {
    const config = await loadUserAiConfig(env.DB, env, user.id);

    const scopeClause = user.partyId
      ? "u.party_id = ?"
      : "a.user_id = ?";
    const scopeVal = user.partyId ?? user.id;

    const activitiesRes = await env.DB.prepare(
      `SELECT u.display_name, a.source, a.title, a.primary_stat, a.xp_awarded, a.occurred_on
       FROM activities a
       JOIN users u ON u.id = a.user_id
       WHERE ${scopeClause}
       ORDER BY a.occurred_on DESC, a.created_at DESC
       LIMIT 15`,
    )
      .bind(scopeVal)
      .all<RecentActivityRow>();

    let challengeSummary: string | null = null;
    if (user.partyId) {
      const ch = await env.DB.prepare(
        "SELECT id, title, mode, target_stats_json, target_points FROM weekly_challenges WHERE party_id = ? AND status = 'active' LIMIT 1",
      )
        .bind(user.partyId)
        .first<ActiveChallengeRow>();
      if (ch) {
        const stats = parseTargetStats(ch.target_stats_json).join("+");
        challengeSummary = `${ch.title} (${ch.mode.toUpperCase()} · ${stats} · target ${ch.target_points} pts)`;
      }
    }

    const activities = (activitiesRes.results ?? []).map((r) => ({
      displayName: r.display_name,
      source: r.source,
      title: r.title,
      primaryStat: r.primary_stat,
      xpAwarded: r.xp_awarded,
      occurredOn: r.occurred_on,
    }));

    const { systemPrompt, userPrompt } = buildDailyRecapPrompts({
      displayName: user.displayName,
      level: user.level,
      hp: user.hp,
      maxHp: user.maxHp,
      streakDays: user.streakDays,
      partyName: user.partyName,
      challengeSummary,
      activities,
    });

    const { rawText, latencyMs } = await callByokAiJson(
      config,
      env,
      systemPrompt,
      userPrompt,
    );
    const chronicle: AiDailyChronicle = normalizeAiDailyChronicle(rawText);
    const nowIso = new Date().toISOString();

    await env.DB.batch([
      env.DB.prepare(
        `UPDATE user_connections SET
          status = 'active',
          last_synced_at = ?,
          last_error = NULL
        WHERE user_id = ? AND provider = 'ai_provider'`,
      ).bind(nowIso, user.id),
      env.DB.prepare(
        `INSERT INTO sync_runs (
          id, user_id, trigger_type, status, events_ingested, summary_json, started_at, finished_at
        ) VALUES (?, ?, 'manual', 'ok', 0, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        user.id,
        JSON.stringify({
          provider: "ai_judge",
          action: "daily_recap",
          preset: config.preset,
          model: config.model,
          latencyMs,
        }),
        startedAt,
        nowIso,
      ),
    ]);

    return jsonResponse({
      ok: true,
      preset: config.preset,
      model: config.model,
      latencyMs,
      activitiesReviewed: activities.length,
      chronicle,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "AI Daily Chronicle failed.";
    await recordAiConnectionError(
      env.DB,
      user.id,
      "daily_recap",
      msg,
      startedAt,
    );
    if (err instanceof AiJudgeError) {
      return jsonResponse({ ok: false, error: err.message }, err.statusCode);
    }
    return jsonResponse({ ok: false, error: msg.slice(0, 280) }, 502);
  }
}
