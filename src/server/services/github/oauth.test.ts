// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearRuntimeEnv, resetEnvCache, setRuntimeEnv } from "../../config/env";
import { AppError } from "../../core/errors";
import {
  buildAuthorizeRedirect,
  exchangeCodeForToken,
  fetchIdentity,
  isOAuthConfigured,
  normalizeReturnTo,
  validateState,
  type OAuthStatePayload,
} from "./oauth";

function withGitHubConfig(): void {
  setRuntimeEnv({
    GITHUB_CLIENT_ID: "client-id",
    GITHUB_CLIENT_SECRET: "client-secret",
  });
  resetEnvCache();
}

function sign(payload: OAuthStatePayload): Promise<string> {
  return Promise.resolve(JSON.stringify(payload));
}

beforeEach(() => {
  clearRuntimeEnv();
  resetEnvCache();
  vi.restoreAllMocks();
});

afterEach(() => {
  clearRuntimeEnv();
  resetEnvCache();
});

describe("normalizeReturnTo", () => {
  it("keeps a same-origin path", () => {
    expect(normalizeReturnTo("/app")).toBe("/app");
    expect(normalizeReturnTo("/app/chat/abc?x=1")).toBe("/app/chat/abc?x=1");
  });

  it.each([
    ["an absolute URL", "https://evil.example/steal"],
    ["a protocol-relative URL", "//evil.example"],
    ["a backslash path", "/\\evil.example"],
    ["a bare word", "app"],
    ["undefined", undefined],
    ["null", null],
  ])("falls back to /app for %s", (_label, input) => {
    expect(normalizeReturnTo(input)).toBe("/app");
  });
});

describe("buildAuthorizeRedirect", () => {
  it("fails cleanly when GitHub is not configured", async () => {
    await expect(
      buildAuthorizeRedirect(new URL("http://localhost:8080/api/v1/github/connect"), sign),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("builds an authorize URL with a state and the registered callback", async () => {
    withGitHubConfig();
    const { url, state, expiresAt } = await buildAuthorizeRedirect(
      new URL("http://localhost:8080/api/v1/github/connect"),
      sign,
    );
    const parsed = new URL(url);

    expect(parsed.origin + parsed.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(parsed.searchParams.get("client_id")).toBe("client-id");
    expect(parsed.searchParams.get("redirect_uri")).toBe(
      "http://localhost:8080/api/v1/github/callback",
    );
    expect(parsed.searchParams.get("state")).toBeTruthy();
    expect(state).toBe(parsed.searchParams.get("state"));
    expect(expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(parsed.searchParams.get("scope")).toBe("repo");
  });

  it("issues a distinct state on every call", async () => {
    withGitHubConfig();
    const requestUrl = new URL("http://localhost:8080/api/v1/github/connect");
    const first = await buildAuthorizeRedirect(requestUrl, sign);
    const second = await buildAuthorizeRedirect(requestUrl, sign);

    const stateOf = (redirect: string) => new URL(redirect).searchParams.get("state");
    expect(stateOf(first.url)).not.toBe(stateOf(second.url));
  });

  it("forces the GitHub account picker when adding another account", async () => {
    withGitHubConfig();
    const { url } = await buildAuthorizeRedirect(
      new URL("http://localhost:8080/api/v1/github/connect"),
      sign,
      "/app",
      { forceAccountChoice: true },
    );
    expect(new URL(url).searchParams.get("prompt")).toBe("select_account");

    const plain = await buildAuthorizeRedirect(
      new URL("http://localhost:8080/api/v1/github/connect"),
      sign,
    );
    expect(new URL(plain.url).searchParams.get("prompt")).toBeNull();
  });

  it("honours the callback origin of the actual request", async () => {
    withGitHubConfig();
    const { url } = await buildAuthorizeRedirect(new URL("https://app.example.com/x"), sign);
    expect(new URL(url).searchParams.get("redirect_uri")).toBe(
      "https://app.example.com/api/v1/github/callback",
    );
  });

  it("reads PKCE from runtime bindings, not process.env", async () => {
    // Cloudflare Workers receive secrets as injected bindings; `process.env` is
    // absent there. A truthy runtime binding must therefore be enough.
    const previous = process.env["GITHUB_USE_PKCE"];
    delete process.env["GITHUB_USE_PKCE"];
    try {
      setRuntimeEnv({
        GITHUB_CLIENT_ID: "client-id",
        GITHUB_CLIENT_SECRET: "client-secret",
        GITHUB_USE_PKCE: "true",
      });
      resetEnvCache();

      let captured: OAuthStatePayload | undefined;
      const { url } = await buildAuthorizeRedirect(
        new URL("http://localhost:8080/api/v1/github/connect"),
        async (payload) => {
          captured = payload;
          return "signed";
        },
      );

      const parsed = new URL(url);
      expect(parsed.searchParams.get("code_challenge")).toBeTruthy();
      expect(parsed.searchParams.get("code_challenge_method")).toBe("plain");
      expect(captured?.verifier).toBe(parsed.searchParams.get("code_challenge"));
    } finally {
      if (previous === undefined) delete process.env["GITHUB_USE_PKCE"];
      else process.env["GITHUB_USE_PKCE"] = previous;
    }
  });

  it("leaves PKCE off by default", async () => {
    withGitHubConfig();
    const { url } = await buildAuthorizeRedirect(
      new URL("http://localhost:8080/api/v1/github/connect"),
      sign,
    );
    expect(new URL(url).searchParams.get("code_challenge")).toBeNull();
  });

  it("stores only a same-origin return path in the state", async () => {
    withGitHubConfig();
    let captured: OAuthStatePayload | undefined;
    await buildAuthorizeRedirect(
      new URL("http://localhost:8080/x"),
      async (payload) => {
        captured = payload;
        return "signed";
      },
      "https://evil.example",
    );

    expect(captured?.returnTo).toBe("/app");
  });
});

describe("validateState", () => {
  const future = () => Math.floor(Date.now() / 1000) + 300;

  it("accepts a matching, unexpired state", async () => {
    const payload: OAuthStatePayload = { state: "abc", returnTo: "/chat", exp: future() };
    const result = await validateState("abc", "cookie", async () => payload);
    expect(result.state).toBe("abc");
  });

  it("rejects when the state does not match", async () => {
    const payload: OAuthStatePayload = { state: "abc", returnTo: "/chat", exp: future() };
    await expect(validateState("attacker", "cookie", async () => payload)).rejects.toThrow(
      /could not be verified/,
    );
  });

  it("rejects when the cookie is missing", async () => {
    await expect(validateState("abc", undefined, async () => undefined)).rejects.toThrow(/expired/);
  });

  it("rejects when the cookie signature does not verify", async () => {
    await expect(validateState("abc", "forged", async () => undefined)).rejects.toThrow(/expired/);
  });

  it("rejects an expired state", async () => {
    const payload: OAuthStatePayload = {
      state: "abc",
      returnTo: "/chat",
      exp: Math.floor(Date.now() / 1000) - 1,
    };
    await expect(validateState("abc", "cookie", async () => payload)).rejects.toThrow(/expired/);
  });

  it("rejects a missing state parameter", async () => {
    await expect(validateState(null, "cookie", async () => undefined)).rejects.toThrow(/expired/);
  });

  it("compares the whole state, not a prefix", async () => {
    const payload: OAuthStatePayload = { state: "abcdef", returnTo: "/chat", exp: future() };
    await expect(validateState("abc", "cookie", async () => payload)).rejects.toThrow(
      /could not be verified/,
    );
  });
});

describe("exchangeCodeForToken", () => {
  it("posts the code and client credentials server-side", async () => {
    withGitHubConfig();
    let seenUrl = "";
    let seenBody = "";
    const result = await exchangeCodeForToken("the-code", undefined, {
      fetcher: async (url, init) => {
        seenUrl = String(url);
        seenBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ access_token: "gho_token", scope: "repo,read:org" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    expect(seenUrl).toBe("https://github.com/login/oauth/access_token");
    expect(seenBody).toContain("code=the-code");
    expect(seenBody).toContain("client_secret=client-secret");
    expect(result.accessToken).toBe("gho_token");
    expect(result.scopes).toEqual(["repo", "read:org"]);
  });

  it("forwards the PKCE verifier when present", async () => {
    withGitHubConfig();
    let seenBody = "";
    await exchangeCodeForToken("c", "the-verifier", {
      fetcher: async (_url, init) => {
        seenBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ access_token: "t" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    expect(seenBody).toContain("code_verifier=the-verifier");
  });

  it("reports a refusal without echoing the payload", async () => {
    withGitHubConfig();
    const error = (await exchangeCodeForToken("bad", undefined, {
      fetcher: async () =>
        new Response(JSON.stringify({ error: "bad_verification_code" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    }).catch((e: unknown) => e)) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("GITHUB_AUTH_FAILED");
    expect(error.message).not.toContain("bad_verification_code");
  });

  it("fails when GitHub returns no access token", async () => {
    withGitHubConfig();
    await expect(
      exchangeCodeForToken("c", undefined, {
        fetcher: async () =>
          new Response(JSON.stringify({}), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      }),
    ).rejects.toThrow(/GitHub authorization failed/);
  });
});

describe("fetchIdentity", () => {
  it("returns the account behind the token", async () => {
    const identity = await fetchIdentity("gho_token", {
      fetcher: async () =>
        new Response(JSON.stringify({ id: 42, login: "prince", avatar_url: "https://a/b.png" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });

    expect(identity).toEqual({ id: 42, login: "prince", avatarUrl: "https://a/b.png" });
  });

  it("rejects an invalid token", async () => {
    await expect(
      fetchIdentity("bad", {
        fetcher: async () => new Response("{}", { status: 401 }),
      }),
    ).rejects.toThrow(/rejected the authorization/);
  });

  it("rejects an unexpected response shape", async () => {
    await expect(
      fetchIdentity("t", {
        fetcher: async () =>
          new Response(JSON.stringify({ nope: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});

describe("isOAuthConfigured", () => {
  it("is false without credentials and true with them", () => {
    expect(isOAuthConfigured()).toBe(false);
    withGitHubConfig();
    expect(isOAuthConfigured()).toBe(true);
  });

  it("is false when only one half of the pair is present", () => {
    setRuntimeEnv({ GITHUB_CLIENT_ID: "only-id" });
    resetEnvCache();
    expect(isOAuthConfigured()).toBe(false);
  });
});
