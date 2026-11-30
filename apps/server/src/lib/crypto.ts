// 100% Web Standard Crypto API (runs identically on Cloudflare Workers, Deno, Bun, and Node 22+)

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const DEV_FALLBACK_KEY = "askpeer-portable-dev-fallback-encryption-key-2026";
const BASE64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new Error("Invalid hex string length.");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out +=
      BASE64URL_ALPHABET[(n >> 18) & 63]! +
      BASE64URL_ALPHABET[(n >> 12) & 63]! +
      BASE64URL_ALPHABET[(n >> 6) & 63]! +
      BASE64URL_ALPHABET[n & 63]!;
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i]! << 16;
    out +=
      BASE64URL_ALPHABET[(n >> 18) & 63]! + BASE64URL_ALPHABET[(n >> 12) & 63]!;
  } else if (rem === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out +=
      BASE64URL_ALPHABET[(n >> 18) & 63]! +
      BASE64URL_ALPHABET[(n >> 12) & 63]! +
      BASE64URL_ALPHABET[(n >> 6) & 63]!;
  }
  return out;
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  const clean = b64url.replace(/=+$/, "");
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE64URL_ALPHABET.indexOf(clean[i]!);
    if (idx < 0) {
      throw new Error("Invalid base64url character.");
    }
    buffer = (buffer << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

export function encodeUtf8Base64Url(text: string): string {
  return bytesToBase64Url(encoder.encode(text));
}

export function decodeUtf8Base64Url(b64url: string): string {
  return decoder.decode(base64UrlToBytes(b64url));
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  if (aBytes.length !== bBytes.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i]! ^ bBytes[i]!;
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const keyBytes = encoder.encode(`askpeer-hmac-v2:${secret}`);
  return globalThis.crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signHmacSha256(
  message: string,
  secret: string,
): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(message) as BufferSource,
  );
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function verifyHmacSha256(
  message: string,
  signatureB64Url: string,
  secret: string,
): Promise<boolean> {
  try {
    const sigBytes = base64UrlToBytes(signatureB64Url);
    const key = await importHmacKey(secret);
    return await globalThis.crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes as BufferSource,
      encoder.encode(message) as BufferSource,
    );
  } catch {
    return false;
  }
}

export async function computePkceS256Challenge(
  codeVerifier: string,
): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    encoder.encode(codeVerifier) as BufferSource,
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

async function importAesKey(
  rawSecret?: string,
  requireExplicitKey = false,
): Promise<CryptoKey> {
  const secret = rawSecret?.trim();
  if (!secret && requireExplicitKey) {
    throw new Error("ASKPEER_ENCRYPTION_KEY is required in production.");
  }
  const effective = secret || DEV_FALLBACK_KEY;
  let keyBytes: Uint8Array;
  if (/^[0-9a-fA-F]{64}$/.test(effective)) {
    keyBytes = hexToBytes(effective);
  } else {
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      encoder.encode(effective),
    );
    keyBytes = new Uint8Array(digest);
  }
  return globalThis.crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptSecret(
  plaintext: string,
  rawSecret?: string,
  requireExplicitKey = false,
): Promise<string> {
  const key = await importAesKey(rawSecret, requireExplicitKey);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    encoder.encode(plaintext) as BufferSource,
  );
  return `v1:${bytesToHex(iv)}:${bytesToHex(new Uint8Array(ciphertext))}`;
}

export async function decryptSecret(
  payload: string,
  rawSecret?: string,
  requireExplicitKey = false,
): Promise<string> {
  const parts = payload.split(":");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted secret format.");
  }
  const key = await importAesKey(rawSecret, requireExplicitKey);
  const iv = hexToBytes(parts[1]!);
  const cipherBytes = hexToBytes(parts[2]!);
  const decrypted = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    cipherBytes as BufferSource,
  );
  return decoder.decode(decrypted);
}

export async function hashApiToken(token: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    encoder.encode(token) as BufferSource,
  );
  return bytesToHex(new Uint8Array(digest));
}

export function generateRandomHexSecret(byteLength = 32): string {
  const random = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(random);
  return bytesToHex(random);
}

export function mintApiToken(): string {
  const random = new Uint8Array(24);
  globalThis.crypto.getRandomValues(random);
  return `ap_${bytesToBase64Url(random)}`;
}

export function mintRecoveryKey(): string {
  const random = new Uint8Array(20);
  globalThis.crypto.getRandomValues(random);
  return `ap_rec_${bytesToBase64Url(random)}`;
}

export function mintOAuthCode(): string {
  const random = new Uint8Array(24);
  globalThis.crypto.getRandomValues(random);
  return `apc_${bytesToBase64Url(random)}`;
}

export function mintOAuthAccessToken(): string {
  const random = new Uint8Array(24);
  globalThis.crypto.getRandomValues(random);
  return `apo_at_${bytesToBase64Url(random)}`;
}

export function mintOAuthRefreshToken(): string {
  const random = new Uint8Array(24);
  globalThis.crypto.getRandomValues(random);
  return `apo_rt_${bytesToBase64Url(random)}`;
}

export function mintOAuthClientSecret(): string {
  const random = new Uint8Array(24);
  globalThis.crypto.getRandomValues(random);
  return `aps_${bytesToBase64Url(random)}`;
}

export function mintMcpSessionId(): string {
  const random = new Uint8Array(18);
  globalThis.crypto.getRandomValues(random);
  return `mcp_${bytesToBase64Url(random)}`;
}

export function mintPairingCode(): string {
  const arr = new Uint32Array(1);
  const codeCount = 900_000;
  const limit = Math.floor(2 ** 32 / codeCount) * codeCount;
  let val = 0;
  do {
    globalThis.crypto.getRandomValues(arr);
    val = arr[0]!;
  } while (val >= limit);
  const sixDigits = 100_000 + (val % codeCount);
  const str = String(sixDigits).padStart(6, "0");
  return `${str.slice(0, 3)}-${str.slice(3)}`;
}

export function normalizePairingCode(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\s\-_.]+/g, "")
    .toUpperCase();
  if (/^[A-Z0-9]{6}$/.test(cleaned)) {
    return `${cleaned.slice(0, 3)}-${cleaned.slice(3)}`;
  }
  return cleaned;
}

export function randomNegativeUserIdNumber(): number {
  const arr = new Uint32Array(2);
  globalThis.crypto.getRandomValues(arr);
  // Safe negative integer in [-9_000_000_000_000, -1_000_000]
  const hi = (arr[0]! & 0x1fffff) * 0x100000000;
  const lo = arr[1]!;
  return -(1_000_000 + ((hi + lo) % 8_000_000_000_000));
}

export function randomId(prefix: string): string {
  const random = new Uint8Array(10);
  globalThis.crypto.getRandomValues(random);
  return `${prefix}_${bytesToBase64Url(random)}`;
}
