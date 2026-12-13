import { AuthEnv, getAuthenticatedUser } from "./auth";
import { decryptJson, isEncryptionKeyConfigured } from "./crypto";
import { ensureDatabaseSchema } from "./db";
import {
  NOTION_API_VERSION,
  NOTION_DAILY_XP_CAP,
  ParsedNotionQuest,
  parseNotionQuestPage,
} from "./notion-parser";
import {
  addDaysToDateString,
  applyHpChange,
  applyXpAndLevelUp,
  calculateQuestRewards,
  computeFallenChallengeSetback,
  computeNextStreak,
  CoreStat,
  DAILY_MISSED_DAMAGE_CAP,
  formatDateInTimeZone,
  isCoreStat,
  MAX_REST_DAYS_PER_WEEK,
  STAT_COLUMN_MAP,
} from "./rpg";

export interface NotionSyncEnv extends AuthEnv {
  NOTION_API_BASE?: string;
}

interface NotionConnectionRow {
  encrypted_secrets: string;
  config_json: string;
  status: string;
  last_synced_at: string | null;
  last_error: string | null;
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
  target_points: number;
}

interface SyncRunRow {
  id: string;
  trigger_type: string;
  status: string;
  events_ingested: number;
  summary_json: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface NotionSyncSummary {
  provider: "notion";
  newQuestsIngested: number;
  skippedAlreadySynced: number;
  openQuestsCount: number;
  totalXpAwarded: number;
  totalGoldAwarded: number;
  totalChallengePoints: number;
  totalHpRecovered: number;
  questsCappedCount: number;
  overdueDailiesCount: number;
  hpDamageDealt: number;
  hpPenaltyFallen: boolean;
  restGraceRecorded: boolean;
  dataSourceId: string;
  dataSourceAutoDiscovered: boolean;
}

class NotionApiError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "NotionApiError";
    this.statusCode = statusCode;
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

function mapNotionHttpError(status: number): NotionApiError {
  if (status === 401) {
    return new NotionApiError(
      401,
      "Notion rejected your Integration Secret (401). Re-copy or rotate your token in Notion and save it in BYOK Key Vault.",
    );
  }
  if (status === 403 || status === 404) {
    return new NotionApiError(
      status,
      `Notion could not access that database (${status}). Open your database in Notion -> ••• -> Connections -> Add your integration.`,
    );
  }
  if (status === 429) {
    return new NotionApiError(
      429,
      "Notion API rate limit hit (429). Wait a moment and try syncing again.",
    );
  }
  return new NotionApiError(502, `Notion API returned HTTP ${status}.`);
}

async function discoverDataSourceId(
  apiBase: string,
  apiKey: string,
  databaseId: string,
): Promise<string> {
  const res = await fetch(`${apiBase}/v1/databases/${databaseId}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Notion-Version": NOTION_API_VERSION,
      Accept: "application/json",
    },
  });

  if (!res.ok) {
    throw mapNotionHttpError(res.status);
  }

  const data = (await res.json()) as {
    data_sources?: Array<{ id?: unknown }>;
  };

  const firstId = data.data_sources?.[0]?.id;
  if (typeof firstId !== "string" || !firstId.trim()) {
    throw new NotionApiError(
      422,
      "Notion returned no data sources for that database ID. Make sure it points to a Notion database.",
    );
  }

  return firstId.trim();
}

async function queryAllDataSourcePages(
  apiBase: string,
  apiKey: string,
  dataSourceId: string,
  maxPages = 3,
): Promise<unknown[]> {
  const pages: unknown[] = [];
  let cursor: string | null = null;

  for (let i = 0; i < maxPages; i += 1) {
    const payload: Record<string, unknown> = {
      page_size: 100,
      sorts: [{ timestamp: "last_edited_time", direction: "descending" }],
    };
    if (cursor) {
      payload.start_cursor = cursor;
    }

    const res = await fetch(
      `${apiBase}/v1/data_sources/${dataSourceId}/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Notion-Version": NOTION_API_VERSION,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
      },
    );

    if (!res.ok) {
      throw mapNotionHttpError(res.status);
    }

    const data = (await res.json()) as {
      results?: unknown[];
      has_more?: boolean;
      next_cursor?: string | null;
    };

    if (Array.isArray(data.results)) {
      pages.push(...data.results);
    }

    if (!data.has_more || typeof data.next_cursor !== "string" || !data.next_cursor) {
      break;
    }
    cursor = data.next_cursor;
  }

  return pages;
}

export async function syncNotionForUser(
  db: D1Database,
  encryptionKey: string,
  apiBase: string,
  userId: string,
  triggerType: "manual" | "cron",
): Promise<{
  summary: NotionSyncSummary;
  levelAfter: number;
  xpAfter: number;
  goldAfter: number;
  hpAfter: number;
  streakDaysAfter: number;
}> {
  const startedAt = new Date().toISOString();

  const connRow = await db
    .prepare(
      "SELECT encrypted_secrets, config_json, status, last_synced_at, last_error FROM user_connections WHERE user_id = ? AND provider = 'notion'",
    )
    .bind(userId)
    .first<NotionConnectionRow>();

  if (!connRow || !connRow.encrypted_secrets) {
    throw new NotionApiError(
      400,
      "Notion Integration Secret is not saved yet. Add it in BYOK Key Vault first.",
    );
  }

  const existingConfig = parseJsonObject(connRow.config_json);
  const databaseId =
    typeof existingConfig.databaseId === "string"
      ? existingConfig.databaseId.trim()
      : "";
  if (!databaseId) {
    throw new NotionApiError(
      400,
      "Notion Database ID is missing. Save your Notion database URL or ID in BYOK Key Vault.",
    );
  }

  let apiKey = "";
  try {
    const decrypted = await decryptJson<{ apiKey?: string }>(
      connRow.encrypted_secrets,
      encryptionKey,
    );
    apiKey = typeof decrypted.apiKey === "string" ? decrypted.apiKey.trim() : "";
  } catch {
    throw new NotionApiError(
      500,
      "Could not decrypt your saved Notion secret. Re-save your Notion token in BYOK Key Vault.",
    );
  }

  if (!apiKey) {
    throw new NotionApiError(
      400,
      "Saved Notion Integration Secret is empty. Re-save it in BYOK Key Vault.",
    );
  }

  try {
    let dataSourceId =
      typeof existingConfig.dataSourceId === "string"
        ? existingConfig.dataSourceId.trim()
        : "";
    let dataSourceAutoDiscovered = false;

    if (!dataSourceId) {
      dataSourceId = await discoverDataSourceId(apiBase, apiKey, databaseId);
      dataSourceAutoDiscovered = true;
    }

    const rawPages = await queryAllDataSourcePages(
      apiBase,
      apiKey,
      dataSourceId,
      3,
    );

    const freshUser = await db
      .prepare(
        "SELECT id, party_id, timezone, level, xp, gold, hp, max_hp, streak_days FROM users WHERE id = ?",
      )
      .bind(userId)
      .first<FreshUserRow>();

    if (!freshUser) {
      throw new NotionApiError(404, "User account not found.");
    }

    const todayStr = formatDateInTimeZone(new Date(), freshUser.timezone);
    const yesterdayStr = addDaysToDateString(todayStr, -1);

    const parsedQuests: ParsedNotionQuest[] = [];
    for (const rawPage of rawPages) {
      const q = parseNotionQuestPage(rawPage, freshUser.timezone, todayStr);
      if (q) parsedQuests.push(q);
    }

    const existingIdsResult = await db
      .prepare(
        "SELECT external_id FROM activities WHERE user_id = ? AND source = 'notion'",
      )
      .bind(userId)
      .all<{ external_id: string }>();
    const existingIds = new Set(
      (existingIdsResult.results ?? []).map((r) => r.external_id),
    );

    const dailyXpResult = await db
      .prepare(
        "SELECT occurred_on, COALESCE(SUM(xp_awarded), 0) AS total_xp FROM activities WHERE user_id = ? AND source = 'notion' GROUP BY occurred_on",
      )
      .bind(userId)
      .all<{ occurred_on: string; total_xp: number }>();
    const dailyNotionXp = new Map<string, number>();
    for (const row of dailyXpResult.results ?? []) {
      dailyNotionXp.set(row.occurred_on, row.total_xp);
    }

    const lastActivityRow = await db
      .prepare(
        "SELECT MAX(occurred_on) AS last_date FROM activities WHERE user_id = ?",
      )
      .bind(userId)
      .first<{ last_date: string | null }>();

    const recentHpStart = addDaysToDateString(todayStr, -40);
    const hpLedgerRows = await db
      .prepare(
        "SELECT event_date, reason, ABS(delta_hp) AS abs_delta FROM hp_ledger WHERE user_id = ? AND event_date >= ?",
      )
      .bind(userId, recentHpStart)
      .all<{ event_date: string; reason: string; abs_delta: number }>();

    const recoverySet = new Set<string>();
    const missedDailyLossMap = new Map<string, number>();
    const restGraceDates: string[] = [];

    for (const entry of hpLedgerRows.results ?? []) {
      if (
        entry.reason === "vit_recovery" ||
        entry.reason === "training_recovery"
      ) {
        recoverySet.add(`${entry.event_date}:${entry.reason}`);
      } else if (entry.reason === "missed_daily") {
        missedDailyLossMap.set(
          entry.event_date,
          (missedDailyLossMap.get(entry.event_date) ?? 0) + entry.abs_delta,
        );
      } else if (entry.reason === "rest_grace") {
        restGraceDates.push(entry.event_date);
      }
    }

    let activeChallenge: ActiveChallengeRow | null = null;
    let activeTargetStats: CoreStat[] = [];
    if (freshUser.party_id) {
      activeChallenge = await db
        .prepare(
          "SELECT id, mode, target_stats_json, target_points FROM weekly_challenges WHERE party_id = ? AND status = 'active' LIMIT 1",
        )
        .bind(freshUser.party_id)
        .first<ActiveChallengeRow>();
      if (activeChallenge) {
        activeTargetStats = parseTargetStats(activeChallenge.target_stats_json);
      }
    }

    const doneQuests = parsedQuests.filter((q) => q.status === "done");
    const newDoneQuests = doneQuests
      .filter((q) => !existingIds.has(q.externalId))
      .sort(
        (a, b) =>
          a.occurredOn.localeCompare(b.occurredOn) ||
          a.lastEditedTime.localeCompare(b.lastEditedTime),
      );
    const skippedAlreadySynced = doneQuests.length - newDoneQuests.length;
    const openQuestsCount = parsedQuests.filter(
      (q) => q.status === "todo" || q.status === "doing",
    ).length;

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

    let totalXpAwarded = 0;
    let totalGoldAwarded = 0;
    let totalChallengePoints = 0;
    let totalHpRecovered = 0;
    let questsCappedCount = 0;
    let overdueDailiesCount = 0;
    let hpDamageDealt = 0;
    let hpPenaltyFallen = false;
    let restGraceRecorded = false;

    const statements: D1PreparedStatement[] = [];
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    for (const quest of newDoneQuests) {
      runningStreak = computeNextStreak(
        runningStreak,
        runningLastDate,
        quest.occurredOn,
      );
      if (!runningLastDate || quest.occurredOn > runningLastDate) {
        runningLastDate = quest.occurredOn;
      }

      const rewards = calculateQuestRewards(
        quest.difficulty,
        runningStreak,
        false,
      );

      const alreadyToday = dailyNotionXp.get(quest.occurredOn) ?? 0;
      const remainingCap = Math.max(0, NOTION_DAILY_XP_CAP - alreadyToday);
      const xpAwarded = Math.min(rewards.xpAwarded, remainingCap);

      let goldAwarded = rewards.goldAwarded;
      let reasoning = `Synced from Notion (${quest.questType}, ${quest.difficulty}).`;

      if (xpAwarded < rewards.xpAwarded) {
        questsCappedCount += 1;
        const ratio =
          rewards.xpAwarded > 0 ? xpAwarded / rewards.xpAwarded : 0;
        goldAwarded = Math.round(rewards.goldAwarded * ratio);
        reasoning += ` Daily Notion XP cap (${NOTION_DAILY_XP_CAP} XP/day) applied.`;
      }

      dailyNotionXp.set(quest.occurredOn, alreadyToday + xpAwarded);

      let challengePts = 0;
      if (
        xpAwarded > 0 &&
        activeChallenge &&
        activeTargetStats.includes(quest.primaryStat)
      ) {
        challengePts = rewards.challengePoints;
      }

      const statGain = xpAwarded > 0 ? rewards.primaryStatGain : 0;
      statGains[quest.primaryStat] += statGain;
      runningGold += goldAwarded;
      totalXpAwarded += xpAwarded;
      totalGoldAwarded += goldAwarded;
      totalChallengePoints += challengePts;

      if (xpAwarded > 0) {
        const levelRes = applyXpAndLevelUp(runningLevel, runningXp, xpAwarded);
        runningLevel = levelRes.level;
        runningXp = levelRes.xp;
      }

      if (
        xpAwarded > 0 &&
        quest.difficulty !== "trivial" &&
        runningHp < freshUser.max_hp
      ) {
        let candidateReason: string | null = null;
        let candidateAmount = 0;
        if (quest.primaryStat === "VIT") {
          candidateReason = "vit_recovery";
          candidateAmount = 10;
        } else if (
          quest.primaryStat === "STR" ||
          quest.primaryStat === "END"
        ) {
          candidateReason = "training_recovery";
          candidateAmount = 5;
        }

        const recoveryKey = `${quest.occurredOn}:${candidateReason}`;
        if (candidateReason && !recoverySet.has(recoveryKey)) {
          const nextHp = Math.min(freshUser.max_hp, runningHp + candidateAmount);
          const recovered = nextHp - runningHp;
          if (recovered > 0) {
            runningHp = nextHp;
            totalHpRecovered += recovered;
            recoverySet.add(recoveryKey);
            statements.push(
              db
                .prepare(
                  `INSERT INTO hp_ledger (
                    id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
                )
                .bind(
                  crypto.randomUUID(),
                  userId,
                  quest.occurredOn,
                  recovered,
                  candidateReason,
                  nextHp,
                  nowIso,
                ),
            );
          }
        }
      }

      const rawMetricsJson = JSON.stringify({
        difficulty: quest.difficulty,
        questType: quest.questType,
        dueDate: quest.dueDate,
        notionUrl: quest.notionUrl,
        streakBonusApplied: rewards.streakBonusApplied,
      });

      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO activities (
              id, user_id, source, external_id, occurred_on, title,
              primary_stat, secondary_stat, scoring_mode,
              xp_awarded, gold_awarded, challenge_points,
              ai_reasoning, raw_metrics_json, created_at
            ) VALUES (?, ?, 'notion', ?, ?, ?, ?, NULL, 'deterministic', ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            userId,
            quest.externalId,
            quest.occurredOn,
            quest.title,
            quest.primaryStat,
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

    let nextEvaluatedDailyDate =
      typeof existingConfig.lastEvaluatedDailyDate === "string"
        ? existingConfig.lastEvaluatedDailyDate
        : undefined;

    if (nextEvaluatedDailyDate !== yesterdayStr) {
      const hasNotionRestForYesterday = parsedQuests.some(
        (q) => q.status === "rest" && q.dueDate === yesterdayStr,
      );

      if (
        hasNotionRestForYesterday &&
        !restGraceDates.includes(yesterdayStr) &&
        !exceedsRestWindow(restGraceDates, yesterdayStr)
      ) {
        restGraceDates.push(yesterdayStr);
        restGraceRecorded = true;
        statements.push(
          db
            .prepare(
              `INSERT INTO hp_ledger (
                id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
              ) VALUES (?, ?, ?, 0, 'rest_grace', ?, 0, ?)`,
            )
            .bind(
              crypto.randomUUID(),
              userId,
              yesterdayStr,
              runningHp,
              nowIso,
            ),
        );
      }

      if (!restGraceDates.includes(yesterdayStr)) {
        const overdueDailies = parsedQuests.filter(
          (q) =>
            q.questType === "daily" &&
            q.dueDate === yesterdayStr &&
            q.status !== "done" &&
            q.status !== "rest",
        );
        overdueDailiesCount = overdueDailies.length;

        if (overdueDailiesCount > 0) {
          const existingLoss = missedDailyLossMap.get(yesterdayStr) ?? 0;
          const actualLoss = Math.min(
            overdueDailiesCount * 15,
            Math.max(0, DAILY_MISSED_DAMAGE_CAP - existingLoss),
          );

          if (actualLoss > 0) {
            hpDamageDealt = actualLoss;
            const outcome = applyHpChange({
              hp: runningHp,
              maxHp: freshUser.max_hp,
              gold: runningGold,
              deltaHp: -actualLoss,
            });
            runningHp = outcome.hpAfter;
            runningGold = outcome.goldAfter;

            if (!outcome.fallen) {
              statements.push(
                db
                  .prepare(
                    `INSERT INTO hp_ledger (
                      id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
                    ) VALUES (?, ?, ?, ?, 'missed_daily', ?, 0, ?)`,
                  )
                  .bind(
                    crypto.randomUUID(),
                    userId,
                    yesterdayStr,
                    -actualLoss,
                    outcome.hpAfter,
                    nowIso,
                  ),
              );
            } else {
              hpPenaltyFallen = true;
              runningStreak = 0;
              const reviveIso = new Date(nowMs + 1).toISOString();
              statements.push(
                db
                  .prepare(
                    `INSERT INTO hp_ledger (
                      id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
                    ) VALUES (?, ?, ?, ?, 'missed_daily', 0, 0, ?)`,
                  )
                  .bind(
                    crypto.randomUUID(),
                    userId,
                    yesterdayStr,
                    -actualLoss,
                    nowIso,
                  ),
                db
                  .prepare(
                    `INSERT INTO hp_ledger (
                      id, user_id, event_date, delta_hp, reason, hp_after, gold_lost, created_at
                    ) VALUES (?, ?, ?, ?, 'fallen_penalty', ?, ?, ?)`,
                  )
                  .bind(
                    crypto.randomUUID(),
                    userId,
                    yesterdayStr,
                    outcome.hpAfter,
                    outcome.hpAfter,
                    outcome.goldLost,
                    reviveIso,
                  ),
              );

              if (activeChallenge && freshUser.party_id) {
                const mode: "coop" | "pvp" =
                  activeChallenge.mode === "pvp" ? "pvp" : "coop";
                const setbackPts = computeFallenChallengeSetback(
                  mode,
                  activeChallenge.target_points,
                );

                if (mode === "coop") {
                  statements.push(
                    db
                      .prepare(
                        `INSERT INTO challenge_contributions (
                          id, challenge_id, user_id, points, penalty_points, updated_at
                        ) VALUES (?, ?, ?, 0, ?, ?)
                        ON CONFLICT(challenge_id, user_id) DO UPDATE SET
                          penalty_points = penalty_points + excluded.penalty_points,
                          updated_at = excluded.updated_at`,
                      )
                      .bind(
                        crypto.randomUUID(),
                        activeChallenge.id,
                        userId,
                        setbackPts,
                        nowIso,
                      ),
                  );
                } else {
                  const oppsResult = await db
                    .prepare(
                      "SELECT id FROM users WHERE party_id = ? AND id != ?",
                    )
                    .bind(freshUser.party_id, userId)
                    .all<{ id: string }>();

                  for (const opp of oppsResult.results ?? []) {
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
                          opp.id,
                          setbackPts,
                          nowIso,
                        ),
                    );
                  }
                }
              }
            }
          }
        }
      }

      nextEvaluatedDailyDate = yesterdayStr;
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
    const nextConfig: Record<string, unknown> = {
      ...existingConfig,
      databaseId,
      dataSourceId,
      updatedAt: finishedAt,
    };
    if (nextEvaluatedDailyDate) {
      nextConfig.lastEvaluatedDailyDate = nextEvaluatedDailyDate;
    }

    const summary: NotionSyncSummary = {
      provider: "notion",
      newQuestsIngested: newDoneQuests.length,
      skippedAlreadySynced,
      openQuestsCount,
      totalXpAwarded,
      totalGoldAwarded,
      totalChallengePoints,
      totalHpRecovered,
      questsCappedCount,
      overdueDailiesCount,
      hpDamageDealt,
      hpPenaltyFallen,
      restGraceRecorded,
      dataSourceId,
      dataSourceAutoDiscovered,
    };

    statements.push(
      db
        .prepare(
          `UPDATE user_connections SET
            status = 'active',
            config_json = ?,
            sync_cursor = ?,
            last_synced_at = ?,
            last_error = NULL
          WHERE user_id = ? AND provider = 'notion'`,
        )
        .bind(JSON.stringify(nextConfig), finishedAt, finishedAt, userId),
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
          newDoneQuests.length,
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
  } catch (err) {
    const finishedAt = new Date().toISOString();
    const rawMsg =
      err instanceof Error ? err.message : "Notion sync failed unexpectedly.";
    const safeMsg = rawMsg.slice(0, 320);

    try {
      await db.batch([
        db
          .prepare(
            "UPDATE user_connections SET last_error = ? WHERE user_id = ? AND provider = 'notion'",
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
            JSON.stringify({ provider: "notion", error: safeMsg }),
            startedAt,
            finishedAt,
          ),
      ]);
    } catch {
      // Do not mask original Notion error if logging fails
    }

    if (err instanceof NotionApiError) {
      throw err;
    }
    throw new NotionApiError(502, `Notion sync failed: ${safeMsg}`);
  }
}

export async function handleSyncNotion(
  request: Request,
  env: NotionSyncEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  if (!isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY)) {
    return jsonResponse(
      {
        ok: false,
        error: "APP_ENCRYPTION_KEY must be configured on Cloudflare to decrypt Notion secrets.",
      },
      503,
    );
  }

  await ensureDatabaseSchema(env.DB);
  const apiBase = (
    env.NOTION_API_BASE?.trim() || "https://api.notion.com"
  ).replace(/\/+$/, "");

  try {
    const result = await syncNotionForUser(
      env.DB,
      env.APP_ENCRYPTION_KEY!,
      apiBase,
      user.id,
      "manual",
    );
    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    if (err instanceof NotionApiError) {
      return jsonResponse({ ok: false, error: err.message }, err.statusCode);
    }
    return jsonResponse(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Notion sync failed.",
      },
      502,
    );
  }
}

export async function handleListSyncRuns(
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

  const runsResult = await env.DB.prepare(
    `SELECT id, trigger_type, status, events_ingested, summary_json, started_at, finished_at
     FROM sync_runs
     WHERE user_id = ?
     ORDER BY started_at DESC
     LIMIT 10`,
  )
    .bind(user.id)
    .all<SyncRunRow>();

  const notionConn = await env.DB.prepare(
    "SELECT (encrypted_secrets != '') AS has_secret, last_synced_at, last_error FROM user_connections WHERE user_id = ? AND provider = 'notion'",
  )
    .bind(user.id)
    .first<{
      has_secret: number;
      last_synced_at: string | null;
      last_error: string | null;
    }>();

  const runs = (runsResult.results ?? []).map((row) => ({
    id: row.id,
    triggerType: row.trigger_type,
    status: row.status,
    eventsIngested: row.events_ingested,
    summary: parseJsonObject(row.summary_json),
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }));

  return jsonResponse({
    ok: true,
    notion: {
      configured: Boolean(notionConn?.has_secret),
      lastSyncedAt: notionConn?.last_synced_at ?? null,
      lastError: notionConn?.last_error ?? null,
    },
    runs,
  });
}
