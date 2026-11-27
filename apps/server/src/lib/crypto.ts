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

export function mintApiToken(): string {
  const random = new Uint8Array(24);
  globalThis.crypto.getRandomValues(random);
  return `ap_${bytesToBase64Url(random)}`;
}

export function randomId(prefix: string): string {
  const random = new Uint8Array(10);
  globalThis.crypto.getRandomValues(random);
  return `${prefix}_${bytesToBase64Url(random)}`;
}
