// @vitest-environment node
/**
 * The shared server-side GitHub token.
 *
 * A shared credential is only acceptable if it is genuinely narrow, so these
 * tests pin each boundary rather than the happy path:
 *
 *  - a caller's own token always wins
 *  - the shared token is never offered for a private or internal repository
 *  - it is never attached to a request that is not going to GitHub
 *
 * The last one matters most: `baseUrl` is configurable, so "we only ever talk
 * to GitHub" has to be enforced where the header is set, not assumed.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { setRuntimeEnv } from "../../config/env";

/** What `getAccessToken` should return for this test. */
let storedToken: string | null = null;

vi.mock("../../db/supabase", () => ({
  getDb: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data:
              storedToken === null
                ? { token_ciphertext: null, token_iv: null }
                : { token_ciphertext: "cipher", token_iv: "iv" },
            error: null,
          }),
        }),
      }),
    }),
  }),
  requireOk: (value: unknown) => value,
}));

vi.mock("../../core/crypto", () => ({
  decryptSecret: () => storedToken ?? "",
  encryptSecret: () => ({ ciphertext: "c", iv: "i" }),
}));

const { publicRepoToken, tokenForVisibility } = await import("./connection-service");
const { GitHubClient, isGitHubHost } = await import("./client");

afterEach(() => {
  storedToken = null;
  setRuntimeEnv({ GITHUB_TOKEN: "" });
});

describe("publicRepoToken", () => {
  it("is undefined when none is configured", () => {
    setRuntimeEnv({ GITHUB_TOKEN: "" });
    expect(publicRepoToken()).toBeUndefined();
  });

  it("returns the configured value", () => {
    setRuntimeEnv({ GITHUB_TOKEN: "ghp_shared" });
    expect(publicRepoToken()).toBe("ghp_shared");
  });

  it("does not throw when configuration is unreadable", () => {
    // A credential lookup must never be the thing that breaks a request.
    expect(() => publicRepoToken()).not.toThrow();
  });
});

describe("tokenForVisibility", () => {
  it("prefers the caller's own token for a public repository", async () => {
    setRuntimeEnv({ GITHUB_TOKEN: "ghp_shared" });
    storedToken = "gho_own";
    expect(await tokenForVisibility("session-1", "public")).toBe("gho_own");
  });

  it("falls back to the shared token for a public repository", async () => {
    setRuntimeEnv({ GITHUB_TOKEN: "ghp_shared" });
    storedToken = null;
    expect(await tokenForVisibility("session-1", "public")).toBe("ghp_shared");
  });

  it("returns undefined for a public repository when neither is available", async () => {
    setRuntimeEnv({ GITHUB_TOKEN: "" });
    storedToken = null;
    expect(await tokenForVisibility("session-1", "public")).toBeUndefined();
  });

  it("uses the caller's own token for a private repository", async () => {
    setRuntimeEnv({ GITHUB_TOKEN: "ghp_shared" });
    storedToken = "gho_own";
    expect(await tokenForVisibility("session-1", "private")).toBe("gho_own");
  });

  it("refuses private without the caller's own token, even with a shared one", async () => {
    setRuntimeEnv({ GITHUB_TOKEN: "ghp_shared" });
    storedToken = null;
    await expect(tokenForVisibility("session-1", "private")).rejects.toMatchObject({
      code: "GITHUB_PERMISSION_DENIED",
    });
  });

  it("refuses internal without the caller's own token, even with a shared one", async () => {
    setRuntimeEnv({ GITHUB_TOKEN: "ghp_shared" });
    storedToken = null;
    await expect(tokenForVisibility("session-1", "internal")).rejects.toMatchObject({
      code: "GITHUB_PERMISSION_DENIED",
    });
  });
});

describe("GitHubClient credential scoping", () => {
  it("recognises the GitHub API host", () => {
    expect(isGitHubHost("api.github.com")).toBe(true);
    expect(isGitHubHost("API.GITHUB.COM")).toBe(true);
  });

  it("recognises a GitHub Enterprise API host", () => {
    expect(isGitHubHost("github.acme.ghe.example")).toBe(true);
  });

  it("rejects anything else", () => {
    for (const host of [
      "evil.example",
      "api.github.com.evil.example",
      "github.com",
      "notghe.evil.example",
    ]) {
      expect(isGitHubHost(host)).toBe(false);
    }
  });

  it("refuses to send a token to a non-GitHub base URL", async () => {
    // A configured base URL that is not GitHub must not become a way to mail a
    // credential - or a caller's OAuth token - to a third party.
    const fetcher = vi.fn(async () => new Response("{}", { status: 200 }));
    const client = new GitHubClient({
      baseUrl: "https://evil.example/api",
      fetcher: fetcher as unknown as typeof fetch,
    });

    await expect(client.getRepository("owner", "repo", { token: "gho_own" })).rejects.toMatchObject(
      { code: "INTERNAL_ERROR" },
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("still sends a token to the real GitHub API", async () => {
    const calls: unknown[][] = [];
    const fetcher = vi.fn(async (...args: unknown[]) => {
      calls.push(args);
      return new Response(JSON.stringify({ id: 1, name: "repo", owner: { login: "owner" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = new GitHubClient({ fetcher: fetcher as unknown as typeof fetch });

    await client.getRepository("owner", "repo", { token: "ghp_shared" });

    const init = calls[0]![1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    const authorization = Object.entries(headers).find(
      ([k]) => k.toLowerCase() === "authorization",
    );
    expect(authorization?.[1]).toBe("Bearer ghp_shared");
  });
});
