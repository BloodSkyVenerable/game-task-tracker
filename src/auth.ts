import {
  constantTimeEqual,
  decryptJson,
  encryptJson,
  fromBase64Url,
  isEncryptionKeyConfigured,
  randomBase64Url,
  sha256Base64Url,
  sha256Hex,
  toBase64Url,
} from "./crypto";
import { ensureDatabaseSchema } from "./db";

export interface AuthEnv {
  DB?: D1Database;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APP_ENCRYPTION_KEY?: string;
}

export interface AuthStatusSummary {
  googleConfigured: boolean;
  encryptionConfigured: boolean;
  callbackUrl: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  partyId: string | null;
  partyName: string | null;
  timezone: string;
  classTitle: string;
  level: number;
  xp: number;
  gold: number;
  hp: number;
  maxHp: number;
  streakDays: number;
  stats: {
    str: number;
    end: number;
    vit: number;
    int: number;
    wis: number;
    dis: number;
  };
  createdAt: string;
  lastPotionAt: string | null;
  sessionExpiresAt: string;
  driveConnected: boolean;
}

interface SessionUserRow {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  party_id: string | null;
  party_name: string | null;
  timezone: string;
  class_title: string;
  level: number;
  xp: number;
  gold: number;
  hp: number;
  max_hp: number;
  streak_days: number;
  stat_str: number;
  stat_end: number;
  stat_vit: number;
  stat_int: number;
  stat_wis: number;
  stat_dis: number;
  created_at: string;
  last_potion_at: string | null;
  session_expires_at: string;
  drive_connected: number;
}

interface OAuthStatePayload {
  state: string;
  codeVerifier: string;
}

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

interface GoogleUserInfo {
  sub?: string;
  email?: string;
  name?: string;
  picture?: string;
}

interface StoredGoogleTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scope: string;
}

export const SESSION_COOKIE_NAME = "gtt_session";
export const OAUTH_STATE_COOKIE_NAME = "gtt_oauth_state";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const OAUTH_STATE_TTL_SECONDS = 60 * 10;
const GOOGLE_SCOPES =
  "openid email profile https://www.googleapis.com/auth/drive.readonly";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get("Cookie");
  if (!header) {
    return {};
  }

  const cookies: Record<string, string> = {};
  const parts = header.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx <= 0) {
      continue;
    }
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function buildCookie(
  name: string,
  value: string,
  opts: {
    maxAge: number;
    secure: boolean;
    sameSite?: "Lax" | "Strict";
    path?: string;
  },
): string {
  const segments = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${opts.path ?? "/"}`,
    "HttpOnly",
    `SameSite=${opts.sameSite ?? "Lax"}`,
    `Max-Age=${opts.maxAge}`,
  ];
  if (opts.secure) {
    segments.push("Secure");
  }
  return segments.join("; ");
}

function redirectWithCookies(
  location: string,
  cookies: string[] = [],
): Response {
  const headers = new Headers({
    Location: location,
    "Cache-Control": "no-store",
  });
  for (const cookie of cookies) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(null, {
    status: 302,
    headers,
  });
}

function jsonNoStore(
  data: unknown,
  status = 200,
  cookies: string[] = [],
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  for (const cookie of cookies) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers,
  });
}

export function getAuthStatusSummary(
  env: AuthEnv,
  origin: string,
): AuthStatusSummary {
  return {
    googleConfigured: Boolean(
      env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim(),
    ),
    encryptionConfigured: isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY),
    callbackUrl: `${origin}/api/auth/google/callback`,
  };
}

export async function getAuthenticatedUser(
  request: Request,
  env: AuthEnv,
): Promise<AuthenticatedUser | null> {
  if (!env.DB) {
    return null;
  }

  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) {
    return null;
  }

  await ensureDatabaseSchema(env.DB);

  const tokenHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();

  const row = await env.DB.prepare(
    `SELECT
      u.id, u.email, u.display_name, u.avatar_url, u.party_id, p.name AS party_name,
      u.timezone, u.class_title, u.level, u.xp, u.gold, u.hp, u.max_hp, u.streak_days,
      u.stat_str, u.stat_end, u.stat_vit, u.stat_int, u.stat_wis, u.stat_dis,
      u.created_at, u.last_potion_at, s.expires_at AS session_expires_at,
      EXISTS(
        SELECT 1 FROM user_connections uc
        WHERE uc.user_id = u.id AND uc.provider = 'google_drive' AND uc.status = 'active' AND uc.encrypted_secrets != ''
      ) AS drive_connected
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN parties p ON p.id = u.party_id
    WHERE s.id = ? AND s.expires_at > ?
    LIMIT 1`,
  )
    .bind(tokenHash, nowIso)
    .first<SessionUserRow>();

  if (!row) {
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    partyId: row.party_id,
    partyName: row.party_name ?? null,
    timezone: row.timezone,
    classTitle: row.class_title,
    level: row.level,
    xp: row.xp,
    gold: row.gold,
    hp: row.hp,
    maxHp: row.max_hp,
    streakDays: row.streak_days,
    stats: {
      str: row.stat_str,
      end: row.stat_end,
      vit: row.stat_vit,
      int: row.stat_int,
      wis: row.stat_wis,
      dis: row.stat_dis,
    },
    createdAt: row.created_at,
    lastPotionAt: row.last_potion_at ?? null,
    sessionExpiresAt: row.session_expires_at,
    driveConnected: Boolean(row.drive_connected),
  };
}

export async function handleGoogleAuthStart(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();

  if (!env.DB || !clientId || !clientSecret) {
    return redirectWithCookies("/?auth_error=not_configured");
  }

  const state = randomBase64Url(24);
  const codeVerifier = randomBase64Url(32);
  const codeChallenge = await sha256Base64Url(codeVerifier);

  const statePayload: OAuthStatePayload = { state, codeVerifier };
  const cookieValue = toBase64Url(encoder.encode(JSON.stringify(statePayload)));

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", `${url.origin}/api/auth/google/callback`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", GOOGLE_SCOPES);
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("include_granted_scopes", "true");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  const stateCookie = buildCookie(OAUTH_STATE_COOKIE_NAME, cookieValue, {
    maxAge: OAUTH_STATE_TTL_SECONDS,
    secure: isHttps,
  });

  return redirectWithCookies(authUrl.toString(), [stateCookie]);
}

export async function handleGoogleAuthCallback(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const clearStateCookie = buildCookie(OAUTH_STATE_COOKIE_NAME, "", {
    maxAge: 0,
    secure: isHttps,
  });

  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();

  if (!env.DB || !clientId || !clientSecret) {
    return redirectWithCookies("/?auth_error=not_configured", [clearStateCookie]);
  }

  if (url.searchParams.get("error")) {
    return redirectWithCookies("/?auth_error=access_denied", [clearStateCookie]);
  }

  const code = url.searchParams.get("code");
  const returnedState = url.searchParams.get("state");
  const cookies = parseCookies(request);
  const rawStateCookie = cookies[OAUTH_STATE_COOKIE_NAME];

  let parsedState: Partial<OAuthStatePayload> | null = null;
  if (rawStateCookie) {
    try {
      parsedState = JSON.parse(
        decoder.decode(fromBase64Url(rawStateCookie)),
      ) as Partial<OAuthStatePayload>;
    } catch {
      parsedState = null;
    }
  }

  if (
    !code ||
    !returnedState ||
    !parsedState?.state ||
    !parsedState?.codeVerifier ||
    !constantTimeEqual(returnedState, parsedState.state)
  ) {
    return redirectWithCookies("/?auth_error=invalid_state", [clearStateCookie]);
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${url.origin}/api/auth/google/callback`,
      grant_type: "authorization_code",
      code_verifier: parsedState.codeVerifier,
    }),
  });

  if (!tokenRes.ok) {
    console.error("Google token exchange failed with status:", tokenRes.status);
    return redirectWithCookies("/?auth_error=token_exchange_failed", [
      clearStateCookie,
    ]);
  }

  const tokenData = (await tokenRes.json()) as GoogleTokenResponse;
  if (!tokenData.access_token) {
    return redirectWithCookies("/?auth_error=token_exchange_failed", [
      clearStateCookie,
    ]);
  }

  const profileRes = await fetch(
    "https://openidconnect.googleapis.com/v1/userinfo",
    {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
      },
    },
  );

  if (!profileRes.ok) {
    console.error("Google userinfo failed with status:", profileRes.status);
    return redirectWithCookies("/?auth_error=userinfo_failed", [
      clearStateCookie,
    ]);
  }

  const profile = (await profileRes.json()) as GoogleUserInfo;
  if (!profile.sub || !profile.email) {
    return redirectWithCookies("/?auth_error=userinfo_failed", [
      clearStateCookie,
    ]);
  }

  await ensureDatabaseSchema(env.DB);

  const nowIso = new Date().toISOString();
  const displayName = (
    profile.name?.trim() ||
    profile.email.split("@")[0] ||
    "Adventurer"
  ).slice(0, 64);
  const avatarUrl =
    typeof profile.picture === "string" &&
    profile.picture.startsWith("https://")
      ? profile.picture
      : null;

  const existingUser = await env.DB.prepare(
    "SELECT id FROM users WHERE google_sub = ?",
  )
    .bind(profile.sub)
    .first<{ id: string }>();

  let userId: string;
  if (existingUser) {
    userId = existingUser.id;
    await env.DB.prepare(
      "UPDATE users SET email = ?, display_name = ?, avatar_url = ? WHERE id = ?",
    )
      .bind(profile.email, displayName, avatarUrl, userId)
      .run();
  } else {
    userId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO users (id, google_sub, email, display_name, avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
      .bind(userId, profile.sub, profile.email, displayName, avatarUrl, nowIso)
      .run();
  }

  if (isEncryptionKeyConfigured(env.APP_ENCRYPTION_KEY)) {
    const encryptionKey = env.APP_ENCRYPTION_KEY!;
    let previousRefreshToken: string | null = null;

    const existingConnection = await env.DB.prepare(
      "SELECT encrypted_secrets, config_json FROM user_connections WHERE user_id = ? AND provider = 'google_drive'",
    )
      .bind(userId)
      .first<{ encrypted_secrets: string; config_json: string }>();

    let existingConfig: Record<string, unknown> = {};
    if (existingConnection?.config_json) {
      try {
        const parsedCfg = JSON.parse(existingConnection.config_json);
        if (parsedCfg && typeof parsedCfg === "object" && !Array.isArray(parsedCfg)) {
          existingConfig = parsedCfg as Record<string, unknown>;
        }
      } catch {
        existingConfig = {};
      }
    }

    if (existingConnection?.encrypted_secrets) {
      try {
        const previousTokens = await decryptJson<StoredGoogleTokens>(
          existingConnection.encrypted_secrets,
          encryptionKey,
        );
        previousRefreshToken = previousTokens.refreshToken ?? null;
      } catch {
        previousRefreshToken = null;
      }
    }

    const finalRefreshToken =
      tokenData.refresh_token ?? previousRefreshToken ?? null;
    const tokenPayload: StoredGoogleTokens = {
      accessToken: tokenData.access_token,
      refreshToken: finalRefreshToken,
      expiresAt: tokenData.expires_in
        ? new Date(Date.now() + tokenData.expires_in * 1000).toISOString()
        : null,
      scope: tokenData.scope ?? GOOGLE_SCOPES,
    };

    const encryptedSecrets = await encryptJson(tokenPayload, encryptionKey);
    const configJson = JSON.stringify({
      ...existingConfig,
      email: profile.email,
      scope: tokenData.scope ?? GOOGLE_SCOPES,
      hasRefreshToken: Boolean(finalRefreshToken),
      connectedAt: nowIso,
    });

    await env.DB.prepare(
      `INSERT INTO user_connections (id, user_id, provider, status, encrypted_secrets, config_json, last_error)
       VALUES (?, ?, 'google_drive', 'active', ?, ?, NULL)
       ON CONFLICT(user_id, provider) DO UPDATE SET
         status = 'active',
         encrypted_secrets = excluded.encrypted_secrets,
         config_json = excluded.config_json,
         last_error = NULL`,
    )
      .bind(crypto.randomUUID(), userId, encryptedSecrets, configJson)
      .run();
  }

  const rawSessionToken = randomBase64Url(32);
  const sessionHash = await sha256Hex(rawSessionToken);
  const expiresAt = new Date(
    Date.now() + SESSION_TTL_SECONDS * 1000,
  ).toISOString();

  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?",
    ).bind(userId, nowIso),
    env.DB.prepare(
      "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    ).bind(sessionHash, userId, expiresAt, nowIso),
  ]);

  const sessionCookie = buildCookie(SESSION_COOKIE_NAME, rawSessionToken, {
    maxAge: SESSION_TTL_SECONDS,
    secure: isHttps,
  });

  return redirectWithCookies("/", [sessionCookie, clearStateCookie]);
}

export async function handleAuthMe(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const authSummary = getAuthStatusSummary(env, url.origin);
  const user = await getAuthenticatedUser(request, env);

  return jsonNoStore({
    ok: true,
    authenticated: Boolean(user),
    ...authSummary,
    user,
  });
}

export async function handleAuthLogout(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE_NAME];

  if (rawToken && env.DB) {
    await ensureDatabaseSchema(env.DB);
    const tokenHash = await sha256Hex(rawToken);
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?")
      .bind(tokenHash)
      .run();
  }

  const clearSessionCookie = buildCookie(SESSION_COOKIE_NAME, "", {
    maxAge: 0,
    secure: isHttps,
  });

  return jsonNoStore({ ok: true, signedOut: true }, 200, [clearSessionCookie]);
}
