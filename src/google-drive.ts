import { AuthEnv } from "./auth";
import { decryptJson, encryptJson, isEncryptionKeyConfigured } from "./crypto";

export interface GoogleDriveEnv extends AuthEnv {
  GOOGLE_DRIVE_API_BASE?: string;
  GOOGLE_OAUTH_TOKEN_URL?: string;
}

export interface DriveMarkdownFile {
  id: string;
  name: string;
  filePath: string;
  modifiedTime: string;
  size: number;
}

export type DriveDeliverableKind = "google_doc" | "google_sheet";

export interface DriveDeliverableFile {
  id: string;
  name: string;
  filePath: string;
  kind: DriveDeliverableKind;
  modifiedTime: string;
}

interface StoredGoogleTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scope: string;
}

interface DriveConnectionRow {
  encrypted_secrets: string;
  config_json: string;
  status: string;
}

interface GoogleRefreshResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

export class DriveApiError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "DriveApiError";
    this.statusCode = statusCode;
  }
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

function mapDriveHttpError(status: number, context: string): DriveApiError {
  if (status === 401) {
    return new DriveApiError(
      401,
      `Google Drive authorization expired or rejected (${context}). Sign out and sign in with Google again.`,
    );
  }
  if (status === 403 || status === 404) {
    return new DriveApiError(
      status,
      `Google Drive could not read that folder/file (${status}). Double-check your folder ID and Drive permissions.`,
    );
  }
  if (status === 429) {
    return new DriveApiError(
      429,
      "Google Drive API rate limit reached (429). Wait a moment and try again.",
    );
  }
  return new DriveApiError(
    502,
    `Google Drive API returned HTTP ${status} while ${context}.`,
  );
}

export async function getValidGoogleDriveAccessToken(
  db: D1Database,
  env: GoogleDriveEnv,
  userId: string,
): Promise<{ accessToken: string; config: Record<string, unknown> }> {
  const row = await db
    .prepare(
      "SELECT encrypted_secrets, config_json, status FROM user_connections WHERE user_id = ? AND provider = 'google_drive'",
    )
    .bind(userId)
    .first<DriveConnectionRow>();

  if (!row || !row.encrypted_secrets) {
    throw new DriveApiError(
      400,
      "Google Drive OAuth token not connected. Sign in with Google first.",
    );
  }

  if (!isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY)) {
    throw new DriveApiError(
      503,
      "APP_ENCRYPTION_KEY must be configured on Cloudflare to decrypt Google Drive tokens.",
    );
  }

  const config = parseJsonObject(row.config_json);
  let tokens: StoredGoogleTokens;
  try {
    tokens = await decryptJson<StoredGoogleTokens>(
      row.encrypted_secrets,
      env.APP_ENCRYPTION_KEY!,
    );
  } catch {
    throw new DriveApiError(
      500,
      "Failed to decrypt Google Drive credentials. Sign out and sign in with Google again.",
    );
  }

  const nowMs = Date.now();
  const expiresMs = tokens.expiresAt ? Date.parse(tokens.expiresAt) : NaN;
  const freshWindowMs = 5 * 60 * 1000;

  if (
    typeof tokens.accessToken === "string" &&
    tokens.accessToken &&
    Number.isFinite(expiresMs) &&
    expiresMs > nowMs + freshWindowMs
  ) {
    return { accessToken: tokens.accessToken, config };
  }

  if (!tokens.refreshToken) {
    if (
      typeof tokens.accessToken === "string" &&
      tokens.accessToken &&
      (!tokens.expiresAt || (Number.isFinite(expiresMs) && expiresMs > nowMs))
    ) {
      return { accessToken: tokens.accessToken, config };
    }
    throw new DriveApiError(
      401,
      "Google Drive token expired and no refresh token is stored. Sign out and sign in with Google again.",
    );
  }

  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new DriveApiError(
      503,
      "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be configured on Cloudflare to refresh Drive tokens.",
    );
  }

  const tokenUrl = (
    env.GOOGLE_OAUTH_TOKEN_URL?.trim() || "https://oauth2.googleapis.com/token"
  ).replace(/\/+$/, "");

  const refreshRes = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: tokens.refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!refreshRes.ok) {
    throw new DriveApiError(
      401,
      "Google Drive token refresh failed. Sign out and sign in with Google again to reconnect.",
    );
  }

  const refreshed = (await refreshRes.json()) as GoogleRefreshResponse;
  if (!refreshed.access_token) {
    throw new DriveApiError(
      401,
      "Google OAuth refresh returned no access token. Sign out and sign in with Google again.",
    );
  }

  const nextTokens: StoredGoogleTokens = {
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token ?? tokens.refreshToken,
    expiresAt: new Date(
      nowMs + (Number(refreshed.expires_in) || 3600) * 1000,
    ).toISOString(),
    scope: refreshed.scope ?? tokens.scope,
  };

  const reEncrypted = await encryptJson(nextTokens, env.APP_ENCRYPTION_KEY!);
  await db
    .prepare(
      "UPDATE user_connections SET encrypted_secrets = ?, status = 'active', last_error = NULL WHERE user_id = ? AND provider = 'google_drive'",
    )
    .bind(reEncrypted, userId)
    .run();

  return { accessToken: refreshed.access_token, config };
}

export async function listMarkdownFilesInDriveFolder(
  driveApiBase: string,
  accessToken: string,
  rootFolderId: string,
  maxFolders = 12,
): Promise<DriveMarkdownFile[]> {
  if (!/^[a-zA-Z0-9_-]{10,128}$/.test(rootFolderId)) {
    throw new DriveApiError(
      400,
      "Invalid Google Drive Obsidian folder ID format.",
    );
  }

  const base = driveApiBase.replace(/\/+$/, "");
  const files: DriveMarkdownFile[] = [];
  const queue: Array<{ id: string; prefix: string }> = [
    { id: rootFolderId, prefix: "" },
  ];
  const visited = new Set<string>();

  while (queue.length > 0 && visited.size < maxFolders) {
    const folder = queue.shift()!;
    if (visited.has(folder.id)) continue;
    visited.add(folder.id);

    let pageToken: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const q = `'${folder.id}' in parents and trashed = false`;
      const params = new URLSearchParams({
        q,
        fields: "nextPageToken,files(id,name,mimeType,modifiedTime,size)",
        pageSize: "100",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) {
        params.set("pageToken", pageToken);
      }

      const res = await fetch(`${base}/drive/v3/files?${params.toString()}`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
      });

      if (!res.ok) {
        throw mapDriveHttpError(res.status, "listing vault folder");
      }

      const data = (await res.json()) as {
        nextPageToken?: string;
        files?: Array<{
          id?: unknown;
          name?: unknown;
          mimeType?: unknown;
          modifiedTime?: unknown;
          size?: unknown;
        }>;
      };

      for (const item of data.files ?? []) {
        const id = typeof item.id === "string" ? item.id.trim() : "";
        const name = typeof item.name === "string" ? item.name.trim() : "";
        const mimeType = typeof item.mimeType === "string" ? item.mimeType : "";
        if (!id || !name || name.startsWith(".")) {
          continue;
        }

        const filePath = folder.prefix ? `${folder.prefix}/${name}` : name;
        if (mimeType === "application/vnd.google-apps.folder") {
          if (visited.size + queue.length < maxFolders) {
            queue.push({ id, prefix: filePath });
          }
          continue;
        }

        if (name.toLowerCase().endsWith(".md")) {
          const parsedSize = Number(item.size ?? 0);
          if (Number.isFinite(parsedSize) && parsedSize > 262144) {
            continue;
          }
          const modifiedTime =
            typeof item.modifiedTime === "string" && item.modifiedTime
              ? item.modifiedTime
              : new Date().toISOString();
          files.push({
            id,
            name,
            filePath,
            modifiedTime,
            size: Number.isFinite(parsedSize) ? parsedSize : 0,
          });
        }
      }

      if (!data.nextPageToken) {
        break;
      }
      pageToken = data.nextPageToken;
    }
  }

  return files;
}

export async function downloadDriveTextFile(
  driveApiBase: string,
  accessToken: string,
  fileId: string,
): Promise<string> {
  const base = driveApiBase.replace(/\/+$/, "");
  const res = await fetch(
    `${base}/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (!res.ok) {
    throw mapDriveHttpError(res.status, "downloading markdown note");
  }

  const text = await res.text();
  return text.length > 128_000 ? text.slice(0, 128_000) : text;
}

export async function listDocsAndSheetsInDriveFolder(
  driveApiBase: string,
  accessToken: string,
  rootFolderId: string,
  maxFolders = 10,
): Promise<DriveDeliverableFile[]> {
  if (!/^[a-zA-Z0-9_-]{10,128}$/.test(rootFolderId)) {
    throw new DriveApiError(
      400,
      "Invalid Google Drive Docs / Sheets folder ID format.",
    );
  }

  const base = driveApiBase.replace(/\/+$/, "");
  const files: DriveDeliverableFile[] = [];
  const queue: Array<{ id: string; prefix: string }> = [
    { id: rootFolderId, prefix: "" },
  ];
  const visited = new Set<string>();

  while (queue.length > 0 && visited.size < maxFolders) {
    const folder = queue.shift()!;
    if (visited.has(folder.id)) continue;
    visited.add(folder.id);

    let pageToken: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const q = `'${folder.id}' in parents and trashed = false`;
      const params = new URLSearchParams({
        q,
        fields: "nextPageToken,files(id,name,mimeType,modifiedTime)",
        pageSize: "100",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) {
        params.set("pageToken", pageToken);
      }

      const res = await fetch(`${base}/drive/v3/files?${params.toString()}`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
      });

      if (!res.ok) {
        throw mapDriveHttpError(res.status, "listing Docs / Sheets folder");
      }

      const data = (await res.json()) as {
        nextPageToken?: string;
        files?: Array<{
          id?: unknown;
          name?: unknown;
          mimeType?: unknown;
          modifiedTime?: unknown;
        }>;
      };

      for (const item of data.files ?? []) {
        const id = typeof item.id === "string" ? item.id.trim() : "";
        const name = typeof item.name === "string" ? item.name.trim() : "";
        const mimeType = typeof item.mimeType === "string" ? item.mimeType : "";
        if (!id || !name || name.startsWith(".")) {
          continue;
        }

        const filePath = folder.prefix ? `${folder.prefix}/${name}` : name;
        if (mimeType === "application/vnd.google-apps.folder") {
          if (visited.size + queue.length < maxFolders) {
            queue.push({ id, prefix: filePath });
          }
          continue;
        }

        let kind: DriveDeliverableKind | null = null;
        if (mimeType === "application/vnd.google-apps.document") {
          kind = "google_doc";
        } else if (mimeType === "application/vnd.google-apps.spreadsheet") {
          kind = "google_sheet";
        }

        if (kind) {
          const modifiedTime =
            typeof item.modifiedTime === "string" && item.modifiedTime
              ? item.modifiedTime
              : new Date().toISOString();
          files.push({
            id,
            name,
            filePath,
            kind,
            modifiedTime,
          });
        }
      }

      if (!data.nextPageToken) {
        break;
      }
      pageToken = data.nextPageToken;
    }
  }

  return files;
}

export async function exportDriveWorkspaceFile(
  driveApiBase: string,
  accessToken: string,
  fileId: string,
  exportMimeType: "text/plain" | "text/csv",
): Promise<string> {
  const base = driveApiBase.replace(/\/+$/, "");
  const res = await fetch(
    `${base}/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(exportMimeType)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (!res.ok) {
    throw mapDriveHttpError(res.status, "exporting Google Workspace file");
  }

  const text = await res.text();
  return text.length > 128_000 ? text.slice(0, 128_000) : text;
}
