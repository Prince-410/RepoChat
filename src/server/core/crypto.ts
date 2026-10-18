/**
 * Cryptographic helpers built on Web Crypto only, so the same code runs under
 * `vite dev` (Node), the Nitro/Cloudflare Workers build, and the test runner
 * without a native dependency.
 *
 * Responsibilities:
 *  - AES-256-GCM encryption of GitHub tokens at rest
 *  - HMAC-SHA256 verification of GitHub webhook signatures
 *  - Signing of the session cookie so its contents cannot be forged client-side
 */

import { getServerEnv } from "../config/env";
import { AppError } from "./errors";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Returns the raw 32-byte AES key material from `TOKEN_ENCRYPTION_KEY`. */
function requireKeyMaterial(): Uint8Array {
  const encoded = getServerEnv().TOKEN_ENCRYPTION_KEY;
  if (!encoded) {
    throw new AppError("CONFIG_INVALID", {
      logReason: "TOKEN_ENCRYPTION_KEY is not set",
    });
  }
  const raw = base64ToBytes(encoded);
  if (raw.length !== 32) {
    throw new AppError("CONFIG_INVALID", {
      logReason: `TOKEN_ENCRYPTION_KEY decodes to ${raw.length} bytes, expected 32`,
    });
  }
  return raw;
}

function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new AppError("CONFIG_INVALID", { logReason: "TOKEN_ENCRYPTION_KEY is not valid base64" });
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  // Chunked to stay well below the argument limit of String.fromCharCode.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function base64ToBytesLoose(value: string): Uint8Array {
  return base64ToBytes(value);
}

export function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64(bytes);
}

export function randomUuid(): string {
  return crypto.randomUUID();
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === "string" ? encoder.encode(input) : input;
  const digest = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message) as BufferSource);
  return bytesToHex(new Uint8Array(signature));
}

/** Length-independent, content-constant-time comparison of two hex strings. */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) {
    // Still burn a comparison so the failure path is not obviously shorter.
    let sink = 0;
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) sink ^= i & 0xff;
    return sink === -1;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

// ---------------------------------------------------------------------------
// Secret encryption at rest
// ---------------------------------------------------------------------------

export interface EncryptedSecret {
  ciphertext: string;
  iv: string;
}

export async function encryptSecret(plaintext: string): Promise<EncryptedSecret> {
  const key = await crypto.subtle.importKey(
    "raw",
    requireKeyMaterial() as BufferSource,
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    encoder.encode(plaintext) as BufferSource,
  );
  return { ciphertext: bytesToBase64(new Uint8Array(ciphertext)), iv: bytesToBase64(iv) };
}

export async function decryptSecret(payload: EncryptedSecret): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    requireKeyMaterial() as BufferSource,
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(payload.iv) as BufferSource },
      key,
      base64ToBytes(payload.ciphertext) as BufferSource,
    );
    return decoder.decode(plaintext);
  } catch (cause) {
    throw new AppError("CONFIG_INVALID", {
      logReason: "stored credential could not be decrypted (wrong key or corrupt row)",
      cause,
    });
  }
}

// ---------------------------------------------------------------------------
// Session cookie signing
// ---------------------------------------------------------------------------

function sessionKey(): Promise<CryptoKey> {
  const secret = getServerEnv().SESSION_SECRET;
  if (!secret) {
    throw new AppError("CONFIG_INVALID", { logReason: "SESSION_SECRET is not set" });
  }
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/** `<payload>.<hmac>` where payload is a base64url JSON object. */
export async function signSessionPayload<T extends object>(payload: T): Promise<string> {
  const key = await sessionKey();
  const body = bytesToBase64(encoder.encode(JSON.stringify(payload)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(body) as BufferSource);
  const mac = bytesToBase64(new Uint8Array(signature))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${body}.${mac}`;
}

export async function verifySessionPayload<T>(value: string): Promise<T | undefined> {
  const separator = value.lastIndexOf(".");
  if (separator <= 0) return undefined;
  const body = value.slice(0, separator);
  const providedMac = value.slice(separator + 1);
  const key = await sessionKey();
  const expected = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(body) as BufferSource),
  );
  const providedBytes = base64ToBytes(providedMac);
  if (expected.length !== providedBytes.length) return undefined;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= (expected[i] ?? 0) ^ (providedBytes[i] ?? 0);
  if (diff !== 0) return undefined;
  try {
    const json = decoder.decode(base64ToBytes(body.replace(/-/g, "+").replace(/_/g, "/")));
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null ? (parsed as T) : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// GitHub webhook signature
// ---------------------------------------------------------------------------

/**
 * Verifies the `X-Hub-Signature-256` header. The raw body must be passed
 * unchanged; re-serializing the parsed JSON would invalidate the signature.
 */
export async function verifyGitHubWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
): Promise<boolean> {
  const secret = getServerEnv().GITHUB_WEBHOOK_SECRET;
  if (!secret || !signatureHeader) return false;
  const expected = `sha256=${await hmacSha256(secret, rawBody)}`;
  return timingSafeEqualHex(expected, signatureHeader);
}
