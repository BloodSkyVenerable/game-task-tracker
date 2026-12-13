import { getAuthenticatedUser } from "./auth";
import { isEncryptionKeyConfigured } from "./crypto";
import { ensureDatabaseSchema } from "./db";
import { DriveDocsSyncSummary, syncDriveDocsForUser } from "./drive-docs";
import { GoogleDriveEnv } from "./google-drive";
import { HevySyncSummary, syncHevyForUser } from "./hevy";
import { NotionSyncSummary, syncNotionForUser } from "./notion";
import { ObsidianSyncSummary, syncObsidianForUser } from "./obsidian";

export interface SyncEnv extends GoogleDriveEnv {
  NOTION_API_BASE?: string;
  HEVY_API_BASE?: string;
}

interface ConnectorOutcome<T> {
  configured: boolean;
  ok: boolean;
  summary: T | null;
  error: string | null;
}

export interface SyncAllUserReport {
  userId: string;
  triggerType: "manual" | "cron";
  ranCount: number;
  succeededCount: number;
  failedCount: number;
  totalEventsIngested: number;
  totalXpAwarded: number;
  totalGoldAwarded: number;
  connectors: {
    notion: ConnectorOutcome<NotionSyncSummary>;
    obsidian: ConnectorOutcome<ObsidianSyncSummary>;
    driveDocs: ConnectorOutcome<DriveDocsSyncSummary>;
    hevy: ConnectorOutcome<HevySyncSummary>;
  };
}

export interface DailyCronReport {
  scheduledTime: string;
  usersProcessed: number;
  connectorsSucceeded: number;
  connectorsFailed: number;
  totalEventsIngested: number;
  totalXpAwarded: number;
}

interface UserConnRow {
  provider: string;
  encrypted_secrets: string;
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

function defaultOutcome<T>(): ConnectorOutcome<T> {
  return {
    configured: false,
    ok: false,
    summary: null,
    error: null,
  };
}

export async function runAllSyncsForUser(
  db: D1Database,
  env: SyncEnv,
  userId: string,
  triggerType: "manual" | "cron",
): Promise<SyncAllUserReport> {
  const connRes = await db
    .prepare(
      `SELECT provider, encrypted_secrets, config_json
       FROM user_connections
       WHERE user_id = ?
         AND provider IN ('notion', 'google_drive', 'hevy')
         AND encrypted_secrets != ''`,
    )
    .bind(userId)
    .all<UserConnRow>();

  const rowsByProvider = new Map<string, UserConnRow>();
  for (const row of connRes.results ?? []) {
    rowsByProvider.set(row.provider, row);
  }

  const connectors: SyncAllUserReport["connectors"] = {
    notion: defaultOutcome<NotionSyncSummary>(),
    obsidian: defaultOutcome<ObsidianSyncSummary>(),
    driveDocs: defaultOutcome<DriveDocsSyncSummary>(),
    hevy: defaultOutcome<HevySyncSummary>(),
  };

  let ranCount = 0;
  let succeededCount = 0;
  let failedCount = 0;
  let totalEventsIngested = 0;
  let totalXpAwarded = 0;
  let totalGoldAwarded = 0;

  const encryptionReady = isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY);

  // 1. Notion Quest Board
  const notionRow = rowsByProvider.get("notion");
  if (notionRow && encryptionReady) {
    connectors.notion.configured = true;
    ranCount += 1;
    const apiBase = (
      env.NOTION_API_BASE?.trim() || "https://api.notion.com"
    ).replace(/\/+$/, "");

    try {
      const res = await syncNotionForUser(
        db,
        env.APP_ENCRYPTION_KEY!,
        apiBase,
        userId,
        triggerType,
      );
      connectors.notion.ok = true;
      connectors.notion.summary = res.summary;
      succeededCount += 1;
      totalEventsIngested += res.summary.newQuestsIngested;
      totalXpAwarded += res.summary.totalXpAwarded;
      totalGoldAwarded += res.summary.totalGoldAwarded;
    } catch (err) {
      connectors.notion.error = (
        err instanceof Error ? err.message : "Notion sync failed."
      ).slice(0, 260);
      failedCount += 1;
    }
  }

  // 2. Google Drive Connectors (Obsidian Zettelkasten + Docs / Sheets Deliverables)
  const driveRow = rowsByProvider.get("google_drive");
  if (driveRow && encryptionReady) {
    const driveCfg = parseJsonObject(driveRow.config_json);
    const obsidianFolderId =
      typeof driveCfg.obsidianFolderId === "string"
        ? driveCfg.obsidianFolderId.trim()
        : "";
    const docsFolderId =
      typeof driveCfg.docsFolderId === "string"
        ? driveCfg.docsFolderId.trim()
        : "";

    if (obsidianFolderId) {
      connectors.obsidian.configured = true;
      ranCount += 1;
      try {
        const res = await syncObsidianForUser(db, env, userId, triggerType);
        connectors.obsidian.ok = true;
        connectors.obsidian.summary = res.summary;
        succeededCount += 1;
        totalEventsIngested += res.summary.activitiesCreated;
        totalXpAwarded += res.summary.totalXpAwarded;
        totalGoldAwarded += res.summary.totalGoldAwarded;
      } catch (err) {
        connectors.obsidian.error = (
          err instanceof Error ? err.message : "Obsidian sync failed."
        ).slice(0, 260);
        failedCount += 1;
      }
    }

    if (docsFolderId) {
      connectors.driveDocs.configured = true;
      ranCount += 1;
      try {
        const res = await syncDriveDocsForUser(db, env, userId, triggerType);
        connectors.driveDocs.ok = true;
        connectors.driveDocs.summary = res.summary;
        succeededCount += 1;
        totalEventsIngested += res.summary.activitiesCreated;
        totalXpAwarded += res.summary.totalXpAwarded;
        totalGoldAwarded += res.summary.totalGoldAwarded;
      } catch (err) {
        connectors.driveDocs.error = (
          err instanceof Error
            ? err.message
            : "Google Docs / Sheets sync failed."
        ).slice(0, 260);
        failedCount += 1;
      }
    }
  }

  // 3. Hevy Strength Training API
  const hevyRow = rowsByProvider.get("hevy");
  if (hevyRow && encryptionReady) {
    connectors.hevy.configured = true;
    ranCount += 1;
    try {
      const res = await syncHevyForUser(db, env, userId, triggerType);
      connectors.hevy.ok = true;
      connectors.hevy.summary = res.summary;
      succeededCount += 1;
      totalEventsIngested += res.summary.workoutsIngested;
      totalXpAwarded += res.summary.totalXpAwarded;
      totalGoldAwarded += res.summary.totalGoldAwarded;
    } catch (err) {
      connectors.hevy.error = (
        err instanceof Error ? err.message : "Hevy sync failed."
      ).slice(0, 260);
      failedCount += 1;
    }
  }

  return {
    userId,
    triggerType,
    ranCount,
    succeededCount,
    failedCount,
    totalEventsIngested,
    totalXpAwarded,
    totalGoldAwarded,
    connectors,
  };
}

export async function handleSyncAll(
  request: Request,
  env: SyncEnv,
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
        error:
          "APP_ENCRYPTION_KEY must be configured on Cloudflare to decrypt connector credentials.",
      },
      503,
    );
  }

  await ensureDatabaseSchema(env.DB);
  const report = await runAllSyncsForUser(env.DB, env, user.id, "manual");

  if (report.ranCount === 0) {
    return jsonResponse(
      {
        ok: false,
        error:
          "No connectors configured yet. Save Notion, Obsidian Drive, Docs/Sheets, or Hevy in BYOK Key Vault first.",
      },
      400,
    );
  }

  if (report.succeededCount === 0 && report.failedCount > 0) {
    const errors = [
      report.connectors.notion.error
        ? `Notion: ${report.connectors.notion.error}`
        : null,
      report.connectors.obsidian.error
        ? `Obsidian: ${report.connectors.obsidian.error}`
        : null,
      report.connectors.driveDocs.error
        ? `Docs/Sheets: ${report.connectors.driveDocs.error}`
        : null,
      report.connectors.hevy.error
        ? `Hevy: ${report.connectors.hevy.error}`
        : null,
    ].filter(Boolean);

    return jsonResponse(
      {
        ok: false,
        error: errors.join(" | ") || "All connector syncs failed.",
        ...report,
      },
      502,
    );
  }

  return jsonResponse({ ok: true, ...report });
}

export async function runScheduledDailySync(
  env: SyncEnv,
  scheduledTimeIso: string,
): Promise<DailyCronReport> {
  if (!env.DB || !isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY)) {
    console.warn(
      JSON.stringify({
        event: "daily_sync_skipped",
        scheduledTime: scheduledTimeIso,
        hasDb: Boolean(env.DB),
        hasEncryptionKey: isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY),
      }),
    );
    return {
      scheduledTime: scheduledTimeIso,
      usersProcessed: 0,
      connectorsSucceeded: 0,
      connectorsFailed: 0,
      totalEventsIngested: 0,
      totalXpAwarded: 0,
    };
  }

  await ensureDatabaseSchema(env.DB);

  const usersRes = await env.DB.prepare(
    `SELECT DISTINCT user_id
     FROM user_connections
     WHERE encrypted_secrets != ''
       AND provider IN ('notion', 'google_drive', 'hevy')
     ORDER BY user_id
     LIMIT 25`,
  ).all<{ user_id: string }>();

  let usersProcessed = 0;
  let connectorsSucceeded = 0;
  let connectorsFailed = 0;
  let totalEventsIngested = 0;
  let totalXpAwarded = 0;

  for (const row of usersRes.results ?? []) {
    try {
      const report = await runAllSyncsForUser(
        env.DB,
        env,
        row.user_id,
        "cron",
      );
      usersProcessed += 1;
      connectorsSucceeded += report.succeededCount;
      connectorsFailed += report.failedCount;
      totalEventsIngested += report.totalEventsIngested;
      totalXpAwarded += report.totalXpAwarded;
    } catch {
      usersProcessed += 1;
      connectorsFailed += 1;
    }
  }

  const summary: DailyCronReport = {
    scheduledTime: scheduledTimeIso,
    usersProcessed,
    connectorsSucceeded,
    connectorsFailed,
    totalEventsIngested,
    totalXpAwarded,
  };

  console.log(
    JSON.stringify({
      event: "daily_sync_completed",
      ...summary,
    }),
  );

  return summary;
}
