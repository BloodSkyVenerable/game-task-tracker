const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface EncryptedEnvelope {
  v: 1;
  alg: "AES-GCM-256";
  iv: string;
  ct: string;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function fromBase64(input: string): Uint8Array<ArrayBuffer> {
  const binary = atob(input);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function fromBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return fromBase64(normalized + padding);
}

export function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(new ArrayBuffer(byteLength));
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return toBase64Url(new Uint8Array(digest));
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const valA = i < bytesA.length ? bytesA[i] : 0;
    const valB = i < bytesB.length ? bytesB[i] : 0;
    diff |= valA ^ valB;
  }
  return diff === 0;
}

export function isEncryptionKeyConfigured(rawKey?: string): boolean {
  return Boolean(rawKey && rawKey.trim().length >= 16);
}

function decodeHex32(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function importAesKey(rawKey: string): Promise<CryptoKey> {
  const trimmed = rawKey.trim();
  if (trimmed.length < 16) {
    throw new Error("APP_ENCRYPTION_KEY must be at least 16 characters");
  }

  let keyBytes: BufferSource;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    keyBytes = decodeHex32(trimmed);
  } else {
    keyBytes = await crypto.subtle.digest("SHA-256", encoder.encode(trimmed));
  }

  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptJson(
  data: unknown,
  rawKey: string,
): Promise<string> {
  const key = await importAesKey(rawKey);
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const plaintext = encoder.encode(JSON.stringify(data));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plaintext,
  );

  const envelope: EncryptedEnvelope = {
    v: 1,
    alg: "AES-GCM-256",
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(cipherBuf)),
  };
  return JSON.stringify(envelope);
}

export async function decryptJson<T>(
  payload: string,
  rawKey: string,
): Promise<T> {
  const parsed = JSON.parse(payload) as Partial<EncryptedEnvelope>;
  if (
    !parsed ||
    parsed.v !== 1 ||
    parsed.alg !== "AES-GCM-256" ||
    typeof parsed.iv !== "string" ||
    typeof parsed.ct !== "string"
  ) {
    throw new Error("Invalid encrypted payload envelope");
  }

  const key = await importAesKey(rawKey);
  const iv = fromBase64(parsed.iv);
  const ct = fromBase64(parsed.ct);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ct,
  );
  return JSON.parse(decoder.decode(plainBuf)) as T;
}
