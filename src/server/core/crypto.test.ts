// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resetEnvCache, setRuntimeEnv } from "../config/env";
import { AppError } from "./errors";
import {
  base64ToBytesLoose,
  bytesToBase64,
  decryptSecret,
  encryptSecret,
  hmacSha256,
  randomToken,
  sha256Hex,
  signSessionPayload,
  timingSafeEqualHex,
  verifyGitHubWebhookSignature,
  verifySessionPayload,
} from "./crypto";

const KEY = Buffer.alloc(32, 3).toString("base64");
const SECRET = "s".repeat(48);

beforeEach(() => {
  setRuntimeEnv({});
  process.env["TOKEN_ENCRYPTION_KEY"] = KEY;
  process.env["SESSION_SECRET"] = SECRET;
  process.env["GITHUB_WEBHOOK_SECRET"] = "webhook-secret";
  resetEnvCache();
});

afterEach(() => {
  delete process.env["TOKEN_ENCRYPTION_KEY"];
  delete process.env["SESSION_SECRET"];
  delete process.env["GITHUB_WEBHOOK_SECRET"];
  resetEnvCache();
  setRuntimeEnv({});
});

describe("encryptSecret / decryptSecret", () => {
  it("round-trips a token", async () => {
    const { ciphertext, iv } = await encryptSecret("gho_live_token_value");
    expect(await decryptSecret({ ciphertext, iv })).toBe("gho_live_token_value");
  });

  it("never stores the plaintext in the ciphertext", async () => {
    const { ciphertext } = await encryptSecret("gho_live_token_value");
    expect(Buffer.from(ciphertext, "base64").toString("utf8")).not.toContain("gho_live");
  });

  it("produces a different ciphertext each time (random IV)", async () => {
    const first = await encryptSecret("same-plaintext");
    const second = await encryptSecret("same-plaintext");
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(first.iv).not.toBe(second.iv);
  });

  it("fails closed when tampered with", async () => {
    const { ciphertext, iv } = await encryptSecret("token");
    const flipped = Buffer.from(ciphertext, "base64");
    flipped[0] = (flipped[0] ?? 0) ^ 0xff;

    await expect(
      decryptSecret({ ciphertext: flipped.toString("base64"), iv }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("refuses to encrypt when no key is configured", async () => {
    delete process.env["TOKEN_ENCRYPTION_KEY"];
    resetEnvCache();

    // The user-facing message stays generic on purpose; the variable name is
    // only ever written to the log.
    const error = await encryptSecret("token").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).message).not.toContain("TOKEN_ENCRYPTION_KEY");
    expect((error as AppError).logReason).toContain("TOKEN_ENCRYPTION_KEY");
  });

  it("rejects a key that is not 32 bytes", async () => {
    process.env["TOKEN_ENCRYPTION_KEY"] = Buffer.alloc(16, 1).toString("base64");
    resetEnvCache();

    const error = await encryptSecret("token").catch((caught: unknown) => caught);
    expect((error as AppError).logReason).toContain("32");
  });
});

describe("hashing", () => {
  it("produces a stable sha256 hex digest", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("produces the known HMAC-SHA256 for a known key and message", async () => {
    expect(await hmacSha256("key", "The quick brown fox jumps over the lazy dog")).toBe(
      "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
    );
  });

  it("generates high-entropy tokens of the requested length", () => {
    expect(base64ToBytesLoose(randomToken(32)).length).toBe(32);
    expect(randomToken(32)).not.toBe(randomToken(32));
  });

  it("round-trips bytes through base64, including binary data", () => {
    const bytes = new Uint8Array([0, 1, 127, 128, 255]);
    expect([...base64ToBytesLoose(bytesToBase64(bytes))]).toEqual([...bytes]);
  });
});

describe("timingSafeEqualHex", () => {
  it("accepts identical strings", () => {
    expect(timingSafeEqualHex("abc123", "abc123")).toBe(true);
  });

  it("rejects a difference in a single character", () => {
    expect(timingSafeEqualHex("abc123", "abc124")).toBe(false);
  });

  it("rejects different lengths without throwing", () => {
    expect(timingSafeEqualHex("abc", "abcd")).toBe(false);
    expect(timingSafeEqualHex("", "a")).toBe(false);
  });
});

describe("session cookie signing", () => {
  it("round-trips a payload", async () => {
    const value = await signSessionPayload({ sid: "abc", exp: 123 });
    expect(await verifySessionPayload(value)).toEqual({ sid: "abc", exp: 123 });
  });

  it("produces a URL-safe value with no padding", async () => {
    const value = await signSessionPayload({ sid: "a".repeat(40), exp: 1 });
    expect(value).not.toMatch(/[+/=]/);
  });

  it("rejects a payload whose body was edited", async () => {
    const value = await signSessionPayload({ sid: "abc", exp: 1 });
    const [body, mac] = value.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ sid: "evil", exp: 999999 }), "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

    expect(await verifySessionPayload(`${forged}.${mac}`)).toBeUndefined();
    expect(await verifySessionPayload(`${body}.${mac}`)).toEqual({ sid: "abc", exp: 1 });
  });

  it("rejects a token signed with a different secret", async () => {
    const value = await signSessionPayload({ sid: "abc", exp: 1 });
    process.env["SESSION_SECRET"] = "a-completely-different-secret-value-32";
    resetEnvCache();

    expect(await verifySessionPayload(value)).toBeUndefined();
  });

  it("rejects malformed input instead of throwing", async () => {
    expect(await verifySessionPayload("")).toBeUndefined();
    expect(await verifySessionPayload("no-dot")).toBeUndefined();
    expect(await verifySessionPayload(".onlymac")).toBeUndefined();
  });

  it("rejects a value whose body is not JSON", async () => {
    const value = await signSessionPayload({ sid: "abc", exp: 1 });
    const mac = value.split(".")[1] as string;
    const notJson = Buffer.from("not json at all", "utf8").toString("base64");
    expect(await verifySessionPayload(`${notJson}.${mac}`)).toBeUndefined();
  });
});

describe("verifyGitHubWebhookSignature", () => {
  it("accepts a correctly signed body", async () => {
    const body = JSON.stringify({ ref: "refs/heads/main" });
    const signature = `sha256=${await hmacSha256("webhook-secret", body)}`;
    expect(await verifyGitHubWebhookSignature(body, signature)).toBe(true);
  });

  it("rejects a body altered after signing", async () => {
    const body = JSON.stringify({ ref: "refs/heads/main" });
    const signature = `sha256=${await hmacSha256("webhook-secret", body)}`;
    expect(await verifyGitHubWebhookSignature(`${body} `, signature)).toBe(false);
  });

  it("rejects a missing signature header", async () => {
    expect(await verifyGitHubWebhookSignature("{}", null)).toBe(false);
  });

  it("rejects everything when no webhook secret is configured", async () => {
    delete process.env["GITHUB_WEBHOOK_SECRET"];
    resetEnvCache();
    expect(await verifyGitHubWebhookSignature("{}", "sha256=deadbeef")).toBe(false);
  });

  it("rejects an unsigned payload that merely claims sha256", async () => {
    expect(await verifyGitHubWebhookSignature("{}", "sha1=abc")).toBe(false);
  });
});
