import { AuthEnv, getAuthenticatedUser } from "./auth";
import {
  encryptJson,
  isEncryptionKeyConfigured,
  randomBase64Url,
  sha256Hex,
} from "./crypto";
import { ensureDatabaseSchema } from "./db";

export const VALID_PROVIDERS = [
  "ai_provider",
  "notion",
  "google_drive",
  "hevy",
  "health_webhook",
] as const;

export type ConnectionProvider = (typeof VALID_PROVIDERS)[number];

export const AI_PRESETS = [
  "google_ai_studio",
  "openai",
  "anthropic",
  "openrouter",
  "groq",
  "ollama",
] as const;

export type AiPreset = (typeof AI_PRESETS)[number];

export interface ConnectionView {
  provider: ConnectionProvider;
  configured: boolean;
  status: string;
  hasSecret: boolean;
  keyHint: string | null;
  config: Record<string, unknown>;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface ConnectionRow {
  provider: string;
  status: string;
  has_secret: number;
  config_json: string;
  last_synced_at: string | null;
  last_error: string | null;
}

interface ExistingConnectionRow {
  encrypted_secrets: string;
  config_json: string;
  status: string;
}

export function isValidProvider(value: string): value is ConnectionProvider {
  return (VALID_PROVIDERS as readonly string[]).includes(value);
}

export function maskSecret(secret: string): string {
  const s = secret.trim();
  if (s.length >= 8) {
    return "..." + s.slice(-4);
  }
  if (s.length >= 4) {
    return "..." + s.slice(-2);
  }
  return "****";
}

export function extractDriveFolderId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    return "";
  }

  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) {
    return folderMatch[1];
  }

  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryMatch) {
    return queryMatch[1];
  }

  if (/^[a-zA-Z0-9_-]{10,128}$/.test(trimmed)) {
    return trimmed;
  }

  throw new Error("Enter a valid Google Drive folder ID or folder URL.");
}

function formatNotionUuid(rawHex32: string): string {
  const h = rawHex32.toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function extractNotionId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    return "";
  }

  const uuidMatch = trimmed.match(
    /([0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12})(?:[?#]|$)/,
  );
  if (uuidMatch) {
    return formatNotionUuid(uuidMatch[1].replace(/-/g, ""));
  }

  const pathPart = trimmed.split(/[?#]/)[0];
  const hexRuns = pathPart.match(/[0-9a-fA-F]{32}/g);
  if (hexRuns && hexRuns.length > 0) {
    return formatNotionUuid(hexRuns[hexRuns.length - 1]);
  }

  throw new Error("Enter a valid Notion Database ID or Notion URL.");
}

function isValidHttpUrl(input: string): boolean {
  try {
    const parsed = new URL(input);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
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

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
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

function sanitizeConfigForClient(
  provider: ConnectionProvider,
  rawConfig: Record<string, unknown>,
): { keyHint: string | null; config: Record<string, unknown> } {
  const keyHint =
    typeof rawConfig.keyHint === "string" ? rawConfig.keyHint : null;

  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawConfig)) {
    if (k === "keyHint" || k === "tokenHash") {
      continue;
    }
    clean[k] = v;
  }

  if (provider === "ai_provider") {
    if (typeof clean.preset !== "string") clean.preset = "google_ai_studio";
    if (typeof clean.model !== "string") clean.model = "gemini-3.5-flash-lite";
    if (typeof clean.baseUrl !== "string") clean.baseUrl = "";
  } else if (provider === "hevy") {
    if (clean.weightUnit !== "lb") clean.weightUnit = "kg";
  }

  return { keyHint, config: clean };
}

function defaultConnectionView(provider: ConnectionProvider): ConnectionView {
  const { config } = sanitizeConfigForClient(provider, {});
  return {
    provider,
    configured: false,
    status: "not_configured",
    hasSecret: false,
    keyHint: null,
    config,
    lastSyncedAt: null,
    lastError: null,
  };
}

async function loadUserConnections(
  db: D1Database,
  userId: string,
): Promise<Record<ConnectionProvider, ConnectionView>> {
  const rowsResult = await db
    .prepare(
      `SELECT
        provider,
        status,
        (encrypted_secrets != '') AS has_secret,
        config_json,
        last_synced_at,
        last_error
      FROM user_connections
      WHERE user_id = ?`,
    )
    .bind(userId)
    .all<ConnectionRow>();

  const result: Record<ConnectionProvider, ConnectionView> = {
    ai_provider: defaultConnectionView("ai_provider"),
    notion: defaultConnectionView("notion"),
    google_drive: defaultConnectionView("google_drive"),
    hevy: defaultConnectionView("hevy"),
    health_webhook: defaultConnectionView("health_webhook"),
  };

  for (const row of rowsResult.results ?? []) {
    if (!isValidProvider(row.provider)) {
      continue;
    }
    const rawConfig = parseJsonObject(row.config_json);
    const { keyHint, config } = sanitizeConfigForClient(row.provider, rawConfig);
    const hasSecret = Boolean(row.has_secret);
    const hasMeaningfulConfig =
      row.provider === "google_drive"
        ? hasSecret || Boolean(config.obsidianFolderId || config.docsFolderId)
        : row.provider === "health_webhook"
          ? hasSecret ||
            config.calorieTarget !== null && config.calorieTarget !== undefined ||
            config.proteinTargetG !== null && config.proteinTargetG !== undefined
          : hasSecret || row.status === "active";

    result[row.provider] = {
      provider: row.provider,
      configured: hasMeaningfulConfig,
      status: row.status,
      hasSecret,
      keyHint,
      config,
      lastSyncedAt: row.last_synced_at,
      lastError: row.last_error,
    };
  }

  return result;
}

function parseOptionalIntTarget(
  val: unknown,
  min: number,
  max: number,
  label: string,
): number | null {
  if (val === undefined || val === null || val === "") {
    return null;
  }
  const num =
    typeof val === "number"
      ? val
      : typeof val === "string" && /^\d+$/.test(val.trim())
        ? Number(val.trim())
        : NaN;
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`${label} must be a whole number between ${min} and ${max}.`);
  }
  return num;
}

export async function handleListConnections(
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
  const url = new URL(request.url);
  const connections = await loadUserConnections(env.DB, user.id);

  return jsonResponse({
    ok: true,
    encryptionConfigured: isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY),
    webhookEndpoint: `${url.origin}/api/webhooks/health`,
    connections,
  });
}

export async function handleSaveConnection(
  request: Request,
  env: AuthEnv,
  providerParam: string,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  if (!isValidProvider(providerParam)) {
    return jsonResponse({ ok: false, error: "Unknown connector provider." }, 400);
  }

  const body = await readJsonBody(request);
  if (!body) {
    return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400);
  }

  await ensureDatabaseSchema(env.DB);

  const existingRow = await env.DB.prepare(
    "SELECT encrypted_secrets, config_json, status FROM user_connections WHERE user_id = ? AND provider = ?",
  )
    .bind(user.id, providerParam)
    .first<ExistingConnectionRow>();

  const existingConfig = parseJsonObject(existingRow?.config_json);
  const existingSecrets = existingRow?.encrypted_secrets ?? "";
  const existingKeyHint =
    typeof existingConfig.keyHint === "string" ? existingConfig.keyHint : null;
  const nowIso = new Date().toISOString();

  let nextStatus = "active";
  let nextEncryptedSecrets = existingSecrets;
  let nextConfig: Record<string, unknown> = {};

  if (providerParam === "ai_provider") {
    const rawPreset =
      typeof body.preset === "string" ? body.preset.trim() : "google_ai_studio";
    if (!(AI_PRESETS as readonly string[]).includes(rawPreset)) {
      return jsonResponse({ ok: false, error: "Invalid AI provider preset." }, 400);
    }

    const defaultModel =
      rawPreset === "google_ai_studio" ? "gemini-3.5-flash-lite" : "";
    const model =
      typeof body.model === "string" && body.model.trim()
        ? body.model.trim()
        : defaultModel;
    if (model.length < 1 || model.length > 80) {
      return jsonResponse(
        { ok: false, error: "Model ID must be between 1 and 80 characters." },
        400,
      );
    }

    const baseUrl =
      typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
    if (baseUrl.length > 256 || (baseUrl && !isValidHttpUrl(baseUrl))) {
      return jsonResponse(
        { ok: false, error: "Base URL must be a valid http:// or https:// URL." },
        400,
      );
    }

    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (apiKey.length > 512) {
      return jsonResponse(
        { ok: false, error: "API key is too long (max 512 characters)." },
        400,
      );
    }

    let nextKeyHint = existingKeyHint;
    if (apiKey) {
      if (!isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY)) {
        return jsonResponse(
          {
            ok: false,
            error: "APP_ENCRYPTION_KEY must be configured on Cloudflare before storing API keys.",
          },
          503,
        );
      }
      nextEncryptedSecrets = await encryptJson(
        { apiKey },
        env.APP_ENCRYPTION_KEY!,
      );
      nextKeyHint = maskSecret(apiKey);
    } else if (existingSecrets) {
      nextEncryptedSecrets = existingSecrets;
    } else if (rawPreset === "ollama") {
      nextEncryptedSecrets = "";
      nextKeyHint = null;
    } else {
      return jsonResponse(
        {
          ok: false,
          error: "API key is required when configuring this AI provider for the first time.",
        },
        400,
      );
    }

    nextStatus = "active";
    nextConfig = {
      preset: rawPreset,
      model,
      baseUrl,
      keyHint: nextKeyHint,
      updatedAt: nowIso,
    };
  } else if (providerParam === "notion") {
    let databaseId = "";
    let dataSourceId = "";
    try {
      databaseId = extractNotionId(
        typeof body.databaseId === "string" ? body.databaseId : "",
      );
      if (!databaseId) {
        return jsonResponse(
          { ok: false, error: "Notion Database ID or URL is required." },
          400,
        );
      }
      if (typeof body.dataSourceId === "string" && body.dataSourceId.trim()) {
        dataSourceId = extractNotionId(body.dataSourceId);
      }
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: err instanceof Error ? err.message : "Invalid Notion ID.",
        },
        400,
      );
    }

    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (apiKey.length > 512) {
      return jsonResponse(
        { ok: false, error: "Notion Integration Secret is too long." },
        400,
      );
    }

    let nextKeyHint = existingKeyHint;
    if (apiKey) {
      if (!isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY)) {
        return jsonResponse(
          {
            ok: false,
            error: "APP_ENCRYPTION_KEY must be configured on Cloudflare before storing API keys.",
          },
          503,
        );
      }
      nextEncryptedSecrets = await encryptJson(
        { apiKey },
        env.APP_ENCRYPTION_KEY!,
      );
      nextKeyHint = maskSecret(apiKey);
    } else if (!existingSecrets) {
      return jsonResponse(
        { ok: false, error: "Notion Integration Secret is required." },
        400,
      );
    }

    nextStatus = "active";
    nextConfig = {
      ...(typeof existingConfig.lastEvaluatedDailyDate === "string"
        ? { lastEvaluatedDailyDate: existingConfig.lastEvaluatedDailyDate }
        : {}),
      databaseId,
      dataSourceId,
      keyHint: nextKeyHint,
      updatedAt: nowIso,
    };
  } else if (providerParam === "google_drive") {
    let obsidianFolderId = "";
    let docsFolderId = "";
    try {
      if (
        typeof body.obsidianFolderId === "string" &&
        body.obsidianFolderId.trim()
      ) {
        obsidianFolderId = extractDriveFolderId(body.obsidianFolderId);
      }
      if (typeof body.docsFolderId === "string" && body.docsFolderId.trim()) {
        docsFolderId = extractDriveFolderId(body.docsFolderId);
      }
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error:
            err instanceof Error ? err.message : "Invalid Google Drive folder.",
        },
        400,
      );
    }

    nextEncryptedSecrets = existingSecrets;
    nextStatus = existingSecrets ? "active" : "configured";
    nextConfig = {
      ...existingConfig,
      obsidianFolderId,
      docsFolderId,
      updatedAt: nowIso,
    };
  } else if (providerParam === "hevy") {
    const weightUnit = body.weightUnit === "lb" ? "lb" : "kg";
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (apiKey.length > 512) {
      return jsonResponse(
        { ok: false, error: "Hevy API key is too long." },
        400,
      );
    }

    let nextKeyHint = existingKeyHint;
    if (apiKey) {
      if (!isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY)) {
        return jsonResponse(
          {
            ok: false,
            error: "APP_ENCRYPTION_KEY must be configured on Cloudflare before storing API keys.",
          },
          503,
        );
      }
      nextEncryptedSecrets = await encryptJson(
        { apiKey },
        env.APP_ENCRYPTION_KEY!,
      );
      nextKeyHint = maskSecret(apiKey);
    } else if (!existingSecrets) {
      return jsonResponse(
        { ok: false, error: "Hevy API key is required." },
        400,
      );
    }

    nextStatus = "active";
    nextConfig = {
      weightUnit,
      keyHint: nextKeyHint,
      updatedAt: nowIso,
    };
  } else if (providerParam === "health_webhook") {
    let calorieTarget: number | null = null;
    let proteinTargetG: number | null = null;
    try {
      calorieTarget = parseOptionalIntTarget(
        body.calorieTarget,
        800,
        10000,
        "Daily calorie target",
      );
      proteinTargetG = parseOptionalIntTarget(
        body.proteinTargetG,
        20,
        500,
        "Daily protein target (g)",
      );
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error:
            err instanceof Error ? err.message : "Invalid nutrition targets.",
        },
        400,
      );
    }

    nextEncryptedSecrets = existingSecrets;
    nextStatus = existingSecrets ? "active" : "configured";
    nextConfig = {
      ...existingConfig,
      calorieTarget,
      proteinTargetG,
      updatedAt: nowIso,
    };
  }

  await env.DB.prepare(
    `INSERT INTO user_connections (id, user_id, provider, status, encrypted_secrets, config_json, last_error)
     VALUES (?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(user_id, provider) DO UPDATE SET
       status = excluded.status,
       encrypted_secrets = excluded.encrypted_secrets,
       config_json = excluded.config_json,
       last_error = NULL`,
  )
    .bind(
      crypto.randomUUID(),
      user.id,
      providerParam,
      nextStatus,
      nextEncryptedSecrets,
      JSON.stringify(nextConfig),
    )
    .run();

  const connections = await loadUserConnections(env.DB, user.id);
  return jsonResponse({
    ok: true,
    connection: connections[providerParam],
  });
}

export async function handleRotateHealthWebhook(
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

  if (!isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY)) {
    return jsonResponse(
      {
        ok: false,
        error: "APP_ENCRYPTION_KEY must be configured before generating webhook tokens.",
      },
      503,
    );
  }

  await ensureDatabaseSchema(env.DB);

  const existingRow = await env.DB.prepare(
    "SELECT config_json FROM user_connections WHERE user_id = ? AND provider = 'health_webhook'",
  )
    .bind(user.id)
    .first<{ config_json: string }>();

  const existingConfig = parseJsonObject(existingRow?.config_json);
  const bearerToken = `gtt_wh_${randomBase64Url(24)}`;
  const tokenHash = await sha256Hex(bearerToken);
  const encryptedSecrets = await encryptJson(
    { bearerToken },
    env.APP_ENCRYPTION_KEY!,
  );
  const nowIso = new Date().toISOString();

  const nextConfig = {
    calorieTarget: existingConfig.calorieTarget ?? null,
    proteinTargetG: existingConfig.proteinTargetG ?? null,
    keyHint: maskSecret(bearerToken),
    tokenHash,
    rotatedAt: nowIso,
  };

  await env.DB.prepare(
    `INSERT INTO user_connections (id, user_id, provider, status, encrypted_secrets, config_json, last_error)
     VALUES (?, ?, 'health_webhook', 'active', ?, ?, NULL)
     ON CONFLICT(user_id, provider) DO UPDATE SET
       status = 'active',
       encrypted_secrets = excluded.encrypted_secrets,
       config_json = excluded.config_json,
       last_error = NULL`,
  )
    .bind(
      crypto.randomUUID(),
      user.id,
      encryptedSecrets,
      JSON.stringify(nextConfig),
    )
    .run();

  const url = new URL(request.url);
  const connections = await loadUserConnections(env.DB, user.id);

  return jsonResponse({
    ok: true,
    bearerToken,
    webhookEndpoint: `${url.origin}/api/webhooks/health`,
    connection: connections.health_webhook,
  });
}

export async function handleDeleteConnection(
  request: Request,
  env: AuthEnv,
  providerParam: string,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ ok: false, error: "Database binding unavailable." }, 503);
  }

  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ ok: false, error: "Authentication required." }, 401);
  }

  if (!isValidProvider(providerParam)) {
    return jsonResponse({ ok: false, error: "Unknown connector provider." }, 400);
  }

  await ensureDatabaseSchema(env.DB);
  await env.DB.prepare(
    "DELETE FROM user_connections WHERE user_id = ? AND provider = ?",
  )
    .bind(user.id, providerParam)
    .run();

  return jsonResponse({
    ok: true,
    provider: providerParam,
    deleted: true,
  });
}
