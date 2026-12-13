import { AuthEnv, getAuthenticatedUser } from "./auth";
import { ensureDatabaseSchema } from "./db";
import {
  DRIVE_DOCS_DAILY_XP_CAP,
  evaluateGoogleDocProgress,
  parseCompletedSheetRows,
  SHEET_RETROACTIVE_WINDOW_DAYS,
} from "./drive-docs-parser";
import {
  DriveApiError,
  exportDriveWorkspaceFile,
  getValidGoogleDriveAccessToken,
  GoogleDriveEnv,
  listDocsAndSheetsInDriveFolder,
} from "./google-drive";
import {
  addDaysToDateString,
  applyXpAndLevelUp,
  computeNextStreak,
  CoreStat,
  formatDateInTimeZone,
  isCoreStat,
  STAT_COLUMN_MAP,
} from "./rpg";

const MAX_EXPORTS_PER_SYNC = 15;

interface ExistingSnapshotRow {
  drive_file_id: string;
  file_kind: string;
  last_word_count: number;
  credited_word_count: number;
  completed_keys_json: string;
  last_modified_at: string;
}

interface SnapshotViewRow {
  id: string;
  drive_file_id: string;
  file_path: string;
  title: string;
  file_kind: string;
  last_word_count: number;
  credited_word_count: number;
  completed_keys_json: string;
  last_modified_at: string;
  updated_at: string;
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

export interface DriveDocsSyncSummary {
  provider: "drive_docs";
  scannedFiles: number;
  docsScanned: number;
  sheetsScanned: number;
  exportedFiles: number;
  unchangedSkipped: number;
  deferredCount: number;
  docMilestonesCreated: number;
  sheetRowsAwarded: number;
  activitiesCreated: number;
  totalWordsDelta: number;
  totalXpAwarded: number;
  totalGoldAwarded: number;
  totalChallengePoints: number;
  cappedCount: number;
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

function parseStringArrayJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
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

export async function syncDriveDocsForUser(
  db: D1Database,
  env: GoogleDriveEnv,
  userId: string,
  triggerType: "manual" | "cron",
): Promise<{
  summary: DriveDocsSyncSummary;
  levelAfter: number;
  xpAfter: number;
  goldAfter: number;
  streakDaysAfter: number;
}> {
  const startedAt = new Date().toISOString();
  const { accessToken, config } = await getValidGoogleDriveAccessToken(
    db,
    env,
    userId,
  );

  const docsFolderId =
    typeof config.docsFolderId === "string" ? config.docsFolderId.trim() : "";
  if (!docsFolderId) {
    throw new DriveApiError(
      400,
      "Save your Google Docs / Sheets folder URL or ID in BYOK Key Vault first.",
    );
  }

  const driveApiBase = (
    env.GOOGLE_DRIVE_API_BASE?.trim() || "https://www.googleapis.com"
  ).replace(/\/+$/, "");

  try {
    const allFiles = await listDocsAndSheetsInDriveFolder(
      driveApiBase,
      accessToken,
      docsFolderId,
      10,
    );

    const docsScanned = allFiles.filter((f) => f.kind === "google_doc").length;
    const sheetsScanned = allFiles.filter(
      (f) => f.kind === "google_sheet",
    ).length;

    const existingSnapshotsRes = await db
      .prepare(
        `SELECT
          drive_file_id, file_kind, last_word_count,
          credited_word_count, completed_keys_json, last_modified_at
        FROM drive_deliverable_snapshots
        WHERE user_id = ?`,
      )
      .bind(userId)
      .all<ExistingSnapshotRow>();

    const existingByFileId = new Map<string, ExistingSnapshotRow>();
    for (const row of existingSnapshotsRes.results ?? []) {
      existingByFileId.set(row.drive_file_id, row);
    }

    const changedFiles = allFiles.filter((file) => {
      const prev = existingByFileId.get(file.id);
      return !prev || prev.last_modified_at !== file.modifiedTime;
    });
    const unchangedSkipped = allFiles.length - changedFiles.length;

    const prioritizedChanged = [...changedFiles]
      .sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime))
      .slice(0, MAX_EXPORTS_PER_SYNC);
    const deferredCount = Math.max(
      0,
      changedFiles.length - prioritizedChanged.length,
    );

    const exported: Array<{
      file: (typeof allFiles)[number];
      text: string;
    }> = [];

    for (const file of prioritizedChanged) {
      const exportMime = file.kind === "google_sheet" ? "text/csv" : "text/plain";
      const text = await exportDriveWorkspaceFile(
        driveApiBase,
        accessToken,
        file.id,
        exportMime,
      );
      exported.push({ file, text });
    }

    exported.sort((a, b) =>
      a.file.modifiedTime.localeCompare(b.file.modifiedTime),
    );

    const freshUser = await db
      .prepare(
        "SELECT id, party_id, timezone, level, xp, gold, hp, max_hp, streak_days FROM users WHERE id = ?",
      )
      .bind(userId)
      .first<FreshUserRow>();

    if (!freshUser) {
      throw new DriveApiError(404, "User account not found.");
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const todayStr = formatDateInTimeZone(new Date(nowMs), freshUser.timezone);
    const retroCutoffDate = addDaysToDateString(
      todayStr,
      -SHEET_RETROACTIVE_WINDOW_DAYS,
    );

    const existingActResult = await db
      .prepare(
        "SELECT external_id FROM activities WHERE user_id = ? AND source IN ('google_docs', 'google_sheets')",
      )
      .bind(userId)
      .all<{ external_id: string }>();
    const existingActivityIds = new Set(
      (existingActResult.results ?? []).map((r) => r.external_id),
    );

    const dailyXpResult = await db
      .prepare(
        "SELECT occurred_on, COALESCE(SUM(xp_awarded), 0) AS total_xp FROM activities WHERE user_id = ? AND source IN ('google_docs', 'google_sheets') GROUP BY occurred_on",
      )
      .bind(userId)
      .all<{ occurred_on: string; total_xp: number }>();
    const dailyDriveDocsXp = new Map<string, number>();
    for (const r of dailyXpResult.results ?? []) {
      dailyDriveDocsXp.set(r.occurred_on, r.total_xp);
    }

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

    let runningLevel = freshUser.level;
    let runningXp = freshUser.xp;
    let runningGold = freshUser.gold;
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

    let docMilestonesCreated = 0;
    let sheetRowsAwarded = 0;
    let activitiesCreated = 0;
    let totalWordsDelta = 0;
    let totalXpAwarded = 0;
    let totalGoldAwarded = 0;
    let totalChallengePoints = 0;
    let cappedCount = 0;

    const statements: D1PreparedStatement[] = [];

    const awardActivity = (params: {
      source: "google_docs" | "google_sheets";
      externalId: string;
      occurredOn: string;
      title: string;
      primaryStat: CoreStat;
      secondaryStat: CoreStat | null;
      baseXp: number;
      baseGold: number;
      primaryStatGain: number;
      secondaryStatGain: number;
      challengePoints: number;
      reasoningPrefix: string;
      rawMetrics: Record<string, unknown>;
    }): boolean => {
      if (params.baseXp <= 0 || existingActivityIds.has(params.externalId)) {
        return false;
      }
      existingActivityIds.add(params.externalId);

      runningStreak = computeNextStreak(
        runningStreak,
        runningLastDate,
        params.occurredOn,
      );
      if (!runningLastDate || params.occurredOn > runningLastDate) {
        runningLastDate = params.occurredOn;
      }

      const streakBonusApplied = runningStreak >= 5;
      const rawGold = streakBonusApplied
        ? Math.round(params.baseGold * 1.25)
        : params.baseGold;

      const alreadyToday = dailyDriveDocsXp.get(params.occurredOn) ?? 0;
      const remainingCap = Math.max(0, DRIVE_DOCS_DAILY_XP_CAP - alreadyToday);
      const xpAwarded = Math.min(params.baseXp, remainingCap);

      let goldAwarded = rawGold;
      let reasoning = params.reasoningPrefix;

      if (xpAwarded < params.baseXp) {
        cappedCount += 1;
        const ratio = params.baseXp > 0 ? xpAwarded / params.baseXp : 0;
        goldAwarded = Math.round(rawGold * ratio);
        reasoning += ` Daily Docs/Sheets XP cap (${DRIVE_DOCS_DAILY_XP_CAP} XP/day) applied.`;
      }
      dailyDriveDocsXp.set(params.occurredOn, alreadyToday + xpAwarded);

      let challengePts = 0;
      if (xpAwarded > 0 && activeChallenge) {
        if (activeTargetStats.includes(params.primaryStat)) {
          challengePts = params.challengePoints;
        } else if (
          params.secondaryStat &&
          activeTargetStats.includes(params.secondaryStat)
        ) {
          challengePts = Math.max(1, Math.round(params.challengePoints * 0.5));
        }
      }

      if (xpAwarded > 0) {
        statGains[params.primaryStat] += params.primaryStatGain;
        if (params.secondaryStat && params.secondaryStatGain > 0) {
          statGains[params.secondaryStat] += params.secondaryStatGain;
        }
        const levelRes = applyXpAndLevelUp(runningLevel, runningXp, xpAwarded);
        runningLevel = levelRes.level;
        runningXp = levelRes.xp;
      }

      activitiesCreated += 1;
      runningGold += goldAwarded;
      totalXpAwarded += xpAwarded;
      totalGoldAwarded += goldAwarded;
      totalChallengePoints += challengePts;

      const rawMetricsJson = JSON.stringify({
        ...params.rawMetrics,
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
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'deterministic', ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            userId,
            params.source,
            params.externalId,
            params.occurredOn,
            params.title,
            params.primaryStat,
            params.secondaryStat,
            xpAwarded,
            goldAwarded,
            challengePts,
            reasoning,
            rawMetricsJson,
            nowIso,
          ),
      );

      return true;
    };

    for (const { file, text } of exported) {
      const prev = existingByFileId.get(file.id);
      const rawModDate = formatDateInTimeZone(
        new Date(file.modifiedTime),
        freshUser.timezone,
      );
      const modDateClamped = rawModDate > todayStr ? todayStr : rawModDate;

      if (file.kind === "google_doc") {
        const evalRes = evaluateGoogleDocProgress({
          text,
          fileName: file.name,
          filePath: file.filePath,
          modifiedTime: file.modifiedTime,
          nowMs,
          prevCreditedWordCount: prev ? prev.credited_word_count : null,
        });

        statements.push(
          db
            .prepare(
              `INSERT INTO drive_deliverable_snapshots (
                id, user_id, drive_file_id, file_path, title, file_kind,
                last_word_count, credited_word_count, completed_keys_json,
                last_modified_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, 'google_doc', ?, ?, '[]', ?, ?)
              ON CONFLICT(user_id, drive_file_id) DO UPDATE SET
                file_path = excluded.file_path,
                title = excluded.title,
                last_word_count = excluded.last_word_count,
                credited_word_count = excluded.credited_word_count,
                last_modified_at = excluded.last_modified_at,
                updated_at = excluded.updated_at`,
            )
            .bind(
              crypto.randomUUID(),
              userId,
              file.id,
              file.filePath,
              file.name,
              evalRes.wordCount,
              evalRes.nextCreditedWordCount,
              file.modifiedTime,
              nowIso,
            ),
        );

        if (evalRes.baseXp > 0) {
          const docExtRaw = `doc:${file.id}:w${evalRes.nextCreditedWordCount}`;
          const docExternalId =
            docExtRaw.length > 180 ? docExtRaw.slice(0, 180) : docExtRaw;
          const added = awardActivity({
            source: "google_docs",
            externalId: docExternalId,
            occurredOn: modDateClamped,
            title: `${file.name} (+${evalRes.deltaWords} words)`.slice(0, 140),
            primaryStat: evalRes.primaryStat,
            secondaryStat: evalRes.secondaryStat,
            baseXp: evalRes.baseXp,
            baseGold: evalRes.baseGold,
            primaryStatGain: evalRes.primaryStatGain,
            secondaryStatGain: evalRes.secondaryStatGain,
            challengePoints: evalRes.challengePoints,
            reasoningPrefix: `Google Doc "${file.name}" milestone (${evalRes.tier}: +${evalRes.deltaWords} words, total ${evalRes.wordCount} words).`,
            rawMetrics: {
              driveFileId: file.id,
              filePath: file.filePath,
              tier: evalRes.tier,
              wordCount: evalRes.wordCount,
              deltaWords: evalRes.deltaWords,
              creditedWordCount: evalRes.nextCreditedWordCount,
            },
          });
          if (added) {
            docMilestonesCreated += 1;
            totalWordsDelta += evalRes.deltaWords;
          }
        }
      } else {
        const parsedRows = parseCompletedSheetRows(text, file.name);
        const prevKeysArr = parseStringArrayJson(prev?.completed_keys_json);
        const prevKeysSet = new Set<string>(prevKeysArr);
        const nextKeysArr = [...prevKeysArr];
        const nextKeysSet = new Set<string>(prevKeysArr);

        const unkeyedRows = parsedRows.filter(
          (row) => !prevKeysSet.has(row.rowKey),
        );
        unkeyedRows.sort((a, b) => {
          const da = a.dateStr ?? modDateClamped;
          const dbDate = b.dateStr ?? modDateClamped;
          return da.localeCompare(dbDate);
        });

        for (const row of unkeyedRows) {
          if (!nextKeysSet.has(row.rowKey)) {
            nextKeysSet.add(row.rowKey);
            nextKeysArr.push(row.rowKey);
          }

          if (!prev && row.dateStr && row.dateStr < retroCutoffDate) {
            continue;
          }

          const occurredOn = row.dateStr
            ? row.dateStr > todayStr
              ? todayStr
              : row.dateStr
            : modDateClamped;

          const rawExt = `sheet:${file.id}:${row.rowKey}`;
          const sheetExternalId =
            rawExt.length > 180 ? rawExt.slice(0, 180) : rawExt;

          const added = awardActivity({
            source: "google_sheets",
            externalId: sheetExternalId,
            occurredOn,
            title: row.title,
            primaryStat: row.primaryStat,
            secondaryStat: row.secondaryStat,
            baseXp: row.baseXp,
            baseGold: row.baseGold,
            primaryStatGain: row.primaryStatGain,
            secondaryStatGain: row.secondaryStatGain,
            challengePoints: row.challengePoints,
            reasoningPrefix: row.summaryNote,
            rawMetrics: {
              driveFileId: file.id,
              filePath: file.filePath,
              rowKey: row.rowKey,
              difficulty: row.difficulty,
            },
          });
          if (added) {
            sheetRowsAwarded += 1;
          }
        }

        const boundedKeys = nextKeysArr.slice(-500);
        statements.push(
          db
            .prepare(
              `INSERT INTO drive_deliverable_snapshots (
                id, user_id, drive_file_id, file_path, title, file_kind,
                last_word_count, credited_word_count, completed_keys_json,
                last_modified_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, 'google_sheet', 0, 0, ?, ?, ?)
              ON CONFLICT(user_id, drive_file_id) DO UPDATE SET
                file_path = excluded.file_path,
                title = excluded.title,
                completed_keys_json = excluded.completed_keys_json,
                last_modified_at = excluded.last_modified_at,
                updated_at = excluded.updated_at`,
            )
            .bind(
              crypto.randomUUID(),
              userId,
              file.id,
              file.filePath,
              file.name,
              JSON.stringify(boundedKeys),
              file.modifiedTime,
              nowIso,
            ),
        );
      }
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
      runningStreak !== freshUser.streak_days ||
      Object.values(statGains).some((v) => v > 0);

    if (userChanged) {
      const setClauses = ["level = ?", "xp = ?", "gold = ?", "streak_days = ?"];
      const bindValues: unknown[] = [
        runningLevel,
        runningXp,
        runningGold,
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
    const summary: DriveDocsSyncSummary = {
      provider: "drive_docs",
      scannedFiles: allFiles.length,
      docsScanned,
      sheetsScanned,
      exportedFiles: exported.length,
      unchangedSkipped,
      deferredCount,
      docMilestonesCreated,
      sheetRowsAwarded,
      activitiesCreated,
      totalWordsDelta,
      totalXpAwarded,
      totalGoldAwarded,
      totalChallengePoints,
      cappedCount,
    };

    statements.push(
      db
        .prepare(
          `UPDATE user_connections SET
            status = 'active',
            sync_cursor = ?,
            last_synced_at = ?,
            last_error = NULL
          WHERE user_id = ? AND provider = 'google_drive'`,
        )
        .bind(finishedAt, finishedAt, userId),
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
          activitiesCreated,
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
      streakDaysAfter: runningStreak,
    };
  } catch (err) {
    const finishedAt = new Date().toISOString();
    const rawMsg =
      err instanceof Error
        ? err.message
        : "Google Docs / Sheets sync failed unexpectedly.";
    const safeMsg = rawMsg.slice(0, 320);

    try {
      await db.batch([
        db
          .prepare(
            "UPDATE user_connections SET last_error = ? WHERE user_id = ? AND provider = 'google_drive'",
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
            JSON.stringify({ provider: "drive_docs", error: safeMsg }),
            startedAt,
            finishedAt,
          ),
      ]);
    } catch {
      // Do not mask original sync error
    }

    if (err instanceof DriveApiError) {
      throw err;
    }
    throw new DriveApiError(502, `Google Docs / Sheets sync failed: ${safeMsg}`);
  }
}

export async function handleSyncDriveDocs(
  request: Request,
  env: GoogleDriveEnv,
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
    const result = await syncDriveDocsForUser(env.DB, env, user.id, "manual");
    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    if (err instanceof DriveApiError) {
      return jsonResponse({ ok: false, error: err.message }, err.statusCode);
    }
    return jsonResponse(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Google Docs / Sheets sync failed.",
      },
      502,
    );
  }
}

export async function handleListDriveDocs(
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

  const filesRes = await env.DB.prepare(
    `SELECT
      id, drive_file_id, file_path, title, file_kind,
      last_word_count, credited_word_count, completed_keys_json,
      last_modified_at, updated_at
    FROM drive_deliverable_snapshots
    WHERE user_id = ?
    ORDER BY last_modified_at DESC`,
  )
    .bind(user.id)
    .all<SnapshotViewRow>();

  const driveConn = await env.DB.prepare(
    "SELECT (encrypted_secrets != '') AS has_secret, config_json, last_synced_at, last_error FROM user_connections WHERE user_id = ? AND provider = 'google_drive'",
  )
    .bind(user.id)
    .first<{
      has_secret: number;
      config_json: string;
      last_synced_at: string | null;
      last_error: string | null;
    }>();

  const driveCfg = parseJsonObject(driveConn?.config_json);
  const docsFolderId =
    typeof driveCfg.docsFolderId === "string"
      ? driveCfg.docsFolderId.trim()
      : "";
  const hasOAuthToken = Boolean(driveConn?.has_secret);

  const rows = filesRes.results ?? [];
  const totals = {
    totalFiles: rows.length,
    docsCount: 0,
    sheetsCount: 0,
    totalCreditedWords: 0,
    totalSheetRowsCompleted: 0,
  };

  const files: Array<{
    id: string;
    driveFileId: string;
    filePath: string;
    title: string;
    fileKind: string;
    lastWordCount: number;
    creditedWordCount: number;
    completedRowsCount: number;
    lastModifiedAt: string;
    updatedAt: string;
  }> = [];

  for (const row of rows) {
    const completedKeysCount = parseStringArrayJson(
      row.completed_keys_json,
    ).length;

    if (row.file_kind === "google_doc") {
      totals.docsCount += 1;
      totals.totalCreditedWords += row.credited_word_count;
    } else if (row.file_kind === "google_sheet") {
      totals.sheetsCount += 1;
      totals.totalSheetRowsCompleted += completedKeysCount;
    }

    if (files.length < 25) {
      files.push({
        id: row.id,
        driveFileId: row.drive_file_id,
        filePath: row.file_path,
        title: row.title,
        fileKind: row.file_kind,
        lastWordCount: row.last_word_count,
        creditedWordCount: row.credited_word_count,
        completedRowsCount: completedKeysCount,
        lastModifiedAt: row.last_modified_at,
        updatedAt: row.updated_at,
      });
    }
  }

  return jsonResponse({
    ok: true,
    connection: {
      hasOAuthToken,
      docsFolderId,
      configured: hasOAuthToken && Boolean(docsFolderId),
      lastSyncedAt: driveConn?.last_synced_at ?? null,
      lastError: driveConn?.last_error ?? null,
    },
    totals,
    files,
  });
}
