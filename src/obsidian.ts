import { AuthEnv, getAuthenticatedUser } from "./auth";
import { ensureDatabaseSchema } from "./db";
import {
  downloadDriveTextFile,
  DriveApiError,
  getValidGoogleDriveAccessToken,
  GoogleDriveEnv,
  listMarkdownFilesInDriveFolder,
} from "./google-drive";
import {
  getGrimoireRank,
  OBSIDIAN_DAILY_XP_CAP,
  ParsedObsidianNote,
  parseObsidianMarkdown,
} from "./obsidian-parser";
import {
  applyXpAndLevelUp,
  computeNextStreak,
  CoreStat,
  formatDateInTimeZone,
  isCoreStat,
  STAT_COLUMN_MAP,
} from "./rpg";

const MAX_DOWNLOADS_PER_SYNC = 20;

interface ExistingSkillBookRow {
  drive_file_id: string;
  last_modified_at: string;
  note_type: string;
  mastery_xp: number;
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

interface SkillBookNoteRow {
  id: string;
  drive_file_id: string;
  file_path: string;
  title: string;
  note_type: string;
  domain: string;
  word_count: number;
  wikilinks_count: number;
  mastery_xp: number;
  last_modified_at: string;
}

export interface ObsidianSyncSummary {
  provider: "obsidian_drive";
  scannedFiles: number;
  downloadedFiles: number;
  unchangedSkipped: number;
  deferredCount: number;
  notesIndexed: number;
  activitiesCreated: number;
  promotedPermanentCount: number;
  mocCompletedCount: number;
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

export async function syncObsidianForUser(
  db: D1Database,
  env: GoogleDriveEnv,
  userId: string,
  triggerType: "manual" | "cron",
): Promise<{
  summary: ObsidianSyncSummary;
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

  const obsidianFolderId =
    typeof config.obsidianFolderId === "string"
      ? config.obsidianFolderId.trim()
      : "";
  if (!obsidianFolderId) {
    throw new DriveApiError(
      400,
      "Save your Obsidian Vault Google Drive folder URL or ID in BYOK Key Vault first.",
    );
  }

  const driveApiBase = (
    env.GOOGLE_DRIVE_API_BASE?.trim() || "https://www.googleapis.com"
  ).replace(/\/+$/, "");

  try {
    const allFiles = await listMarkdownFilesInDriveFolder(
      driveApiBase,
      accessToken,
      obsidianFolderId,
      12,
    );

    const existingNotesResult = await db
      .prepare(
        "SELECT drive_file_id, last_modified_at, note_type, mastery_xp FROM skill_book_notes WHERE user_id = ?",
      )
      .bind(userId)
      .all<ExistingSkillBookRow>();

    const existingByFileId = new Map<string, ExistingSkillBookRow>();
    for (const row of existingNotesResult.results ?? []) {
      existingByFileId.set(row.drive_file_id, row);
    }

    const changedFiles = allFiles.filter((file) => {
      const prev = existingByFileId.get(file.id);
      return !prev || prev.last_modified_at !== file.modifiedTime;
    });
    const unchangedSkipped = allFiles.length - changedFiles.length;

    const prioritizedChanged = [...changedFiles]
      .sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime))
      .slice(0, MAX_DOWNLOADS_PER_SYNC);
    const deferredCount = Math.max(
      0,
      changedFiles.length - prioritizedChanged.length,
    );

    const downloaded: Array<{
      file: (typeof allFiles)[number];
      parsed: ParsedObsidianNote;
    }> = [];

    for (const file of prioritizedChanged) {
      const content = await downloadDriveTextFile(
        driveApiBase,
        accessToken,
        file.id,
      );
      const parsed = parseObsidianMarkdown({
        filePath: file.filePath,
        fileName: file.name,
        content,
      });
      downloaded.push({ file, parsed });
    }

    downloaded.sort((a, b) =>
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

    const todayStr = formatDateInTimeZone(new Date(), freshUser.timezone);

    const existingActResult = await db
      .prepare(
        "SELECT external_id FROM activities WHERE user_id = ? AND source = 'obsidian_drive'",
      )
      .bind(userId)
      .all<{ external_id: string }>();
    const existingActivityIds = new Set(
      (existingActResult.results ?? []).map((r) => r.external_id),
    );

    const dailyXpResult = await db
      .prepare(
        "SELECT occurred_on, COALESCE(SUM(xp_awarded), 0) AS total_xp FROM activities WHERE user_id = ? AND source = 'obsidian_drive' GROUP BY occurred_on",
      )
      .bind(userId)
      .all<{ occurred_on: string; total_xp: number }>();
    const dailyObsidianXp = new Map<string, number>();
    for (const r of dailyXpResult.results ?? []) {
      dailyObsidianXp.set(r.occurred_on, r.total_xp);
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

    let activitiesCreated = 0;
    let promotedPermanentCount = 0;
    let mocCompletedCount = 0;
    let totalXpAwarded = 0;
    let totalGoldAwarded = 0;
    let totalChallengePoints = 0;
    let cappedCount = 0;

    const statements: D1PreparedStatement[] = [];
    const nowIso = new Date().toISOString();

    for (const { file, parsed } of downloaded) {
      statements.push(
        db
          .prepare(
            `INSERT INTO skill_book_notes (
              id, user_id, drive_file_id, file_path, title, note_type,
              domain, word_count, wikilinks_count, mastery_xp, last_modified_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id, drive_file_id) DO UPDATE SET
              file_path = excluded.file_path,
              title = excluded.title,
              note_type = excluded.note_type,
              domain = excluded.domain,
              word_count = excluded.word_count,
              wikilinks_count = excluded.wikilinks_count,
              mastery_xp = excluded.mastery_xp,
              last_modified_at = excluded.last_modified_at`,
          )
          .bind(
            crypto.randomUUID(),
            userId,
            file.id,
            file.filePath,
            parsed.title,
            parsed.noteType,
            parsed.domain,
            parsed.wordCount,
            parsed.wikilinksCount,
            parsed.masteryXp,
            file.modifiedTime,
          ),
      );

      const externalId = `${file.id}:${parsed.noteType}`;
      if (parsed.baseXp > 0 && !existingActivityIds.has(externalId)) {
        existingActivityIds.add(externalId);

        const rawModDate = formatDateInTimeZone(
          new Date(file.modifiedTime),
          freshUser.timezone,
        );
        const occurredOn = rawModDate > todayStr ? todayStr : rawModDate;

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
          ? Math.round(parsed.baseGold * 1.25)
          : parsed.baseGold;

        const alreadyToday = dailyObsidianXp.get(occurredOn) ?? 0;
        const remainingCap = Math.max(0, OBSIDIAN_DAILY_XP_CAP - alreadyToday);
        const xpAwarded = Math.min(parsed.baseXp, remainingCap);

        let goldAwarded = rawGold;
        let reasoning = `Zettelkasten ${parsed.noteType} note in "${parsed.domain}" (${parsed.wordCount} words, ${parsed.wikilinksCount} wikilinks).`;

        if (xpAwarded < parsed.baseXp) {
          cappedCount += 1;
          const ratio = parsed.baseXp > 0 ? xpAwarded / parsed.baseXp : 0;
          goldAwarded = Math.round(rawGold * ratio);
          reasoning += ` Daily Obsidian XP cap (${OBSIDIAN_DAILY_XP_CAP} XP/day) applied.`;
        }
        dailyObsidianXp.set(occurredOn, alreadyToday + xpAwarded);

        let challengePts = 0;
        if (xpAwarded > 0 && activeChallenge) {
          if (activeTargetStats.includes(parsed.primaryStat)) {
            challengePts = parsed.challengePoints;
          } else if (
            parsed.secondaryStat &&
            activeTargetStats.includes(parsed.secondaryStat)
          ) {
            challengePts = Math.max(1, Math.round(parsed.challengePoints * 0.5));
          }
        }

        if (xpAwarded > 0) {
          statGains[parsed.primaryStat] += parsed.primaryStatGain;
          if (parsed.secondaryStat && parsed.secondaryStatGain > 0) {
            statGains[parsed.secondaryStat] += parsed.secondaryStatGain;
          }
          const levelRes = applyXpAndLevelUp(runningLevel, runningXp, xpAwarded);
          runningLevel = levelRes.level;
          runningXp = levelRes.xp;
        }

        activitiesCreated += 1;
        if (parsed.noteType === "permanent") promotedPermanentCount += 1;
        if (parsed.noteType === "moc") mocCompletedCount += 1;
        runningGold += goldAwarded;
        totalXpAwarded += xpAwarded;
        totalGoldAwarded += goldAwarded;
        totalChallengePoints += challengePts;

        const rawMetricsJson = JSON.stringify({
          noteType: parsed.noteType,
          domain: parsed.domain,
          wordCount: parsed.wordCount,
          wikilinksCount: parsed.wikilinksCount,
          masteryXp: parsed.masteryXp,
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
              ) VALUES (?, ?, 'obsidian_drive', ?, ?, ?, ?, ?, 'deterministic', ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              crypto.randomUUID(),
              userId,
              externalId,
              occurredOn,
              parsed.title,
              parsed.primaryStat,
              parsed.secondaryStat,
              xpAwarded,
              goldAwarded,
              challengePts,
              reasoning,
              rawMetricsJson,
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
    const summary: ObsidianSyncSummary = {
      provider: "obsidian_drive",
      scannedFiles: allFiles.length,
      downloadedFiles: downloaded.length,
      unchangedSkipped,
      deferredCount,
      notesIndexed: downloaded.length,
      activitiesCreated,
      promotedPermanentCount,
      mocCompletedCount,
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
      err instanceof Error ? err.message : "Obsidian sync failed unexpectedly.";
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
            JSON.stringify({ provider: "obsidian_drive", error: safeMsg }),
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
    throw new DriveApiError(502, `Obsidian sync failed: ${safeMsg}`);
  }
}

export async function handleSyncObsidian(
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
    const result = await syncObsidianForUser(env.DB, env, user.id, "manual");
    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    if (err instanceof DriveApiError) {
      return jsonResponse({ ok: false, error: err.message }, err.statusCode);
    }
    return jsonResponse(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Obsidian sync failed.",
      },
      502,
    );
  }
}

export async function handleGetSkillBook(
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

  const notesResult = await env.DB.prepare(
    `SELECT
      id, drive_file_id, file_path, title, note_type, domain,
      word_count, wikilinks_count, mastery_xp, last_modified_at
    FROM skill_book_notes
    WHERE user_id = ?
    ORDER BY last_modified_at DESC`,
  )
    .bind(user.id)
    .all<SkillBookNoteRow>();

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
  const obsidianFolderId =
    typeof driveCfg.obsidianFolderId === "string"
      ? driveCfg.obsidianFolderId.trim()
      : "";
  const hasOAuthToken = Boolean(driveConn?.has_secret);

  const rows = notesResult.results ?? [];
  const totals = {
    totalNotes: rows.length,
    permanentCount: 0,
    mocCount: 0,
    literatureCount: 0,
    fleetingCount: 0,
    totalWords: 0,
    totalWikilinks: 0,
    totalMasteryXp: 0,
  };

  const chapterMap = new Map<
    string,
    {
      domain: string;
      noteCount: number;
      permanentCount: number;
      mocCount: number;
      totalWords: number;
      totalWikilinks: number;
      masteryXp: number;
    }
  >();

  for (const row of rows) {
    totals.totalWords += row.word_count;
    totals.totalWikilinks += row.wikilinks_count;
    totals.totalMasteryXp += row.mastery_xp;

    if (row.note_type === "permanent") totals.permanentCount += 1;
    else if (row.note_type === "moc") totals.mocCount += 1;
    else if (row.note_type === "literature") totals.literatureCount += 1;
    else totals.fleetingCount += 1;

    const existing = chapterMap.get(row.domain) ?? {
      domain: row.domain,
      noteCount: 0,
      permanentCount: 0,
      mocCount: 0,
      totalWords: 0,
      totalWikilinks: 0,
      masteryXp: 0,
    };
    existing.noteCount += 1;
    if (row.note_type === "permanent") existing.permanentCount += 1;
    if (row.note_type === "moc") existing.mocCount += 1;
    existing.totalWords += row.word_count;
    existing.totalWikilinks += row.wikilinks_count;
    existing.masteryXp += row.mastery_xp;
    chapterMap.set(row.domain, existing);
  }

  const chapters = Array.from(chapterMap.values())
    .sort(
      (a, b) =>
        b.masteryXp - a.masteryXp || a.domain.localeCompare(b.domain),
    )
    .map((ch) => ({
      ...ch,
      rankInfo: getGrimoireRank(ch.masteryXp),
    }));

  const recentNotes = rows.slice(0, 20).map((row) => ({
    id: row.id,
    driveFileId: row.drive_file_id,
    filePath: row.file_path,
    title: row.title,
    noteType: row.note_type,
    domain: row.domain,
    wordCount: row.word_count,
    wikilinksCount: row.wikilinks_count,
    masteryXp: row.mastery_xp,
    lastModifiedAt: row.last_modified_at,
  }));

  return jsonResponse({
    ok: true,
    connection: {
      hasOAuthToken,
      obsidianFolderId,
      configured: hasOAuthToken && Boolean(obsidianFolderId),
      lastSyncedAt: driveConn?.last_synced_at ?? null,
      lastError: driveConn?.last_error ?? null,
    },
    totals,
    chapters,
    recentNotes,
  });
}
