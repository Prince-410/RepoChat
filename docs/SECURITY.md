# Security

Scope: what is implemented in this repository today, and what is explicitly
**not** implemented yet. Items marked _planned_ are tracked in
`docs/DEPLOYMENT.md`.

Every mechanism below is covered by a test, and the test is named so the claim
can be checked rather than trusted. Three defects found during the Phase 6
review are called out inline, because each was invisible in the logs.

## Secrets

| Rule                                       | Where it is enforced                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| No secret reaches the browser              | `src/server/config/env.ts` throws at module scope if imported where `window` exists; `src/server/db/supabase.ts` does the same |
| No secret reaches the browser (structural) | `src/server/core/route.ts` loads `http.ts` via dynamic `import()`, so route files have no static path to server modules        |
| Values are never logged                    | `src/server/core/logger.ts` redacts by key name and by token shape before serialization                                        |
| Values are never returned                  | No API response type includes a credential field; `github_connections` columns are never selected by any handler               |

Server secrets come from `process.env` in development and from platform bindings
in production. `setRuntimeEnv()` accepts the binding object in `src/server.ts`,
so a Cloudflare Workers deployment needs no `process.env`.

Verified against the production build: scanning `.output/public/**/*.js` finds no
`SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY`, `service_role`, `LLM_API_KEY`
or `@/server/` reference. Re-run that scan after any change that adds a server
import to a component.

## What is stored, and how

GitHub access tokens are encrypted with **AES-256-GCM** before insert
(`src/server/core/crypto.ts`), using a 32-byte key from `TOKEN_ENCRYPTION_KEY`.
A fresh 96-bit IV is generated per encryption. The key is never stored alongside
the ciphertext, and a wrong key fails closed with a generic error.

`TOKEN_ENCRYPTION_KEY` is required for storing tokens. With only a public
repository the product works without it, so it is validated by
`describeReadiness()` rather than at boot — see _Configuration failures_ below.

## Authentication and sessions

- The browser never holds a token. Identity is an **HTTP-only, SameSite=Lax,
  signed cookie** (`repochat_session`) carrying `{sid, exp}`, HMAC-SHA256 signed
  with `SESSION_SECRET`. The payload is opaque to the client and cannot be
  forged because the signature is verified in constant time.
- **Anonymous sessions are allowed by design.** The brief requires the public
  demo to work without GitHub login, so a guest session owns its repositories
  and chats. Connecting GitHub upgrades the session rather than replacing it.
- Session ids are UUIDs from the database, never client-supplied.

## CSRF

State-changing methods must pass `assertSameOrigin()` (`src/server/core/http.ts`),
which requires **all three** of:

1. `Sec-Fetch-Site` is `same-origin` or `none` — set by the browser and
   unforgeable from a cross-site form post
2. `Origin`, when present, is either in the `FRONTEND_ORIGIN` allowlist or has a
   host **exactly equal** to the request host
3. the custom `x-repochat-request` header — which forces a CORS preflight that
   only allowlisted origins receive

The assertion runs **before** the handler, so no handler can observe a request
that has not been verified (`api-route.test.ts` → "enforces the gate before the
handler runs").

> **Fixed in Phase 6.** Origin comparison was `origin.endsWith(requestHost)`, a
> suffix test on a host. That accepted any origin whose tail happened to line up,
> so `https://notexample-localhost:8080` passed a check meant for
> `http://localhost:8080`. It is now an exact host comparison, and an unparseable
> `Origin` is refused rather than throwing.

`src/start.ts` additionally installs TanStack Start's CSRF middleware for server
functions.

## CORS

Only origins in `FRONTEND_ORIGIN` receive `Access-Control-Allow-Origin`; any
other origin gets no CORS headers at all, **including on the `OPTIONS`
preflight**. Credentials are allowed only for an allowlisted origin, and
`Vary: Origin` is always set so a shared cache cannot serve one origin's
response to another.

## Authorization

Repository-level authorization runs in three places (see
`docs/ARCHITECTURE.md`): the API layer, the database RPCs, and RLS. A repository
belonging to another session returns **404, not 403**, so the API cannot be used
to enumerate valid repository ids.

RLS is enabled **and forced** on every table with **no policies created**, so
`anon` and `authenticated` have no access. Only the service-role key, used only
from server code, bypasses it.

**Verified against the live database**, not only in application code.
`src/test/integration/multi-tenant.test.ts` creates two sessions and a probe
repository, then asserts the second session

- is refused by `assertRepositoryOwnership` with `NOT_FOUND` and never `FORBIDDEN`,
- sees an empty listing scoped to itself,
- cannot delete the row, and the row survives.

The suite loads `.env` itself, because Vitest does not — without that the file
would skip silently and a green run would mean nothing. When credentials are
genuinely absent it logs a warning and skips; when they are present but the
database is unreachable, it **fails**.

## Rate limiting

Per-route fixed-window limits, keyed by route + method + client address + session,
so one abusive client cannot consume another's budget
(`api-route.test.ts` → "gives separate sessions separate budgets", "keeps
separate routes on separate budgets"). `GITHUB_*`, indexing, search, chat and
webhook endpoints have their own limits.

> **Fixed in Phase 6.** The client address came from `X-Forwarded-For`,
> read unconditionally. In this runtime a handler receives a Web `Request`, not
> a socket, so there is no way to read the real peer — every forwarded header is
> whatever the caller chose to send. Because the address is part of the rate
> limit key, rotating the header minted a fresh bucket per request and disabled
> the limiter entirely. `X-Forwarded-For` is now ignored; `CF-Connecting-IP` and
> `X-Real-IP` are believed only when `TRUSTED_PROXY_HEADERS=true`. With the
> default off, every caller appears as `unknown` and bucketing rests on the
> server-issued session id, which cannot be forged. Pinned by "does not let a
> rotated X-Forwarded-For mint a new bucket".

Counting happens in Postgres (`fn_rate_limit`, migration `0002_rate_limit.sql`)
so the budget is **shared across instances** rather than per process. The
increment is a plain `UPDATE ... SET count = count + 1`, which takes a row lock,
so concurrent callers cannot interleave between the read and the write.

> **Bug found by testing, worth recording.** The window start was originally
> computed with `extract(epoch from now())::integer`, which **rounds to
> nearest** rather than truncating. Two callers arriving near a window boundary
> therefore derived window starts one second apart, wrote to two different
> "same" windows, and reset each other's count: a 50-call burst against a limit
> of 3 admitted **12**. `floor()` fixed it. The burst case is now asserted in
> `rate-limit.test.ts`, because a rate limiter that quietly admits four times
> its budget looks exactly like one that works.

The window is keyed on the row rather than reset by a scheduled job, and stale
rows are pruned on write, so nothing needs a cron for the limiter itself.

The bucket key is the route, method, client address and an identity: the
existing session id, or `new-session` for a request whose session was just
minted. A cookie-less caller receives a fresh session on every request, so
keying on that new id would hand it a fresh budget each time. Such requests share
one bucket per address until the client sends its cookie back
(`api-route.test.ts` → "does not let a cookie-less caller mint a fresh bucket
per request").

_Limitation:_ the shared counter costs one database round trip per request. Set
`RATE_LIMIT_DISTRIBUTED=false` to fall back to the in-process window, which is
free and correct for a single instance — but N instances then mean N times the
intended limit.

## Input handling

- JSON bodies are capped at 1 MB and rejected on `content-length` _and_ on actual
  size, so an understated `content-length` does not slip past
  (`api-route.test.ts` → "rejects an oversized body that lied about
  content-length").
- Every payload is validated with zod; failures return a field-level code, never
  the offending value.
- Pagination clamps rather than trusts: `limit` is bounded to `[1, 100]` and
  `offset` to `[0, ∞)`, even for `?limit=-5` or `?limit=abc`.
- Question length is capped by `MAX_QUESTION_CHARS`.
- Repository paths are normalized and validated before use, preventing traversal
  (`normalizeRepoPath`, used by the file-content endpoint).
- **No arbitrary URL is ever fetched.** There is no clone-URL input anywhere in
  the API; repository sources are restricted to GitHub repository ids verified
  against the session.
- A GitHub credential is attached only when the target host is GitHub. `baseUrl`
  is configurable (tests, GitHub Enterprise), so this is enforced where the
  header is set rather than assumed — `api.github.com.evil.example` is refused,
  which a naive suffix check would have allowed
  (`shared-token.test.ts` → "rejects anything else", "refuses to send a token to
  a non-GitHub base URL").
- The correlation id is taken from `x-request-id` only when it matches
  `[A-Za-z0-9._-]{8,128}`; anything else is replaced with a fresh UUID, so a
  caller cannot inject header syntax or a forged lookup key into the logs.
- `files/content` has its own `MAX_RENDER_BYTES` (400 KB) and answers 413 for
  anything larger, independent of the request body cap.

## The shared GitHub token

`GITHUB_TOKEN` is an optional server-side credential that exists for one
reason: unauthenticated GitHub allows 60 requests/hour, and indexing costs
roughly one request per indexable file. Without it, indexing a modest
repository from a shared IP is not viable.

It is scoped three ways, each enforced by a test in
`src/server/services/github/shared-token.test.ts`:

| Rule                                                | Why                                                                                                                                     |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| A caller's own OAuth token always wins              | A connected user must never be billed against, or throttled by, the deployment's budget                                                 |
| Never used for `private` or `internal` repositories | It cannot become a path to reading something private; those still return `GITHUB_PERMISSION_DENIED` without the caller's own credential |
| Never attached to a non-GitHub host                 | `baseUrl` is configurable, so this is checked at the header, not assumed                                                                |

The trade-off is real and stated rather than hidden: **everyone who uses the
deployment without connecting GitHub shares one rate-limit budget.** That is
why the token is optional, and why connecting GitHub remains the better path
for a user who cares about their own quota.

It is stored as an environment secret like any other — never in the database,
never in a response, never logged.

## Errors

The error envelope is always:

```json
{ "error": { "code": "REPOSITORY_NOT_INDEXED", "message": "…", "request_id": "…" } }
```

`AppError` separates `message` (safe, shown to the user) from `logReason`
(operational detail, logged only). An unhandled exception produces a generic
message with no stack, no path and no provider payload. Asserted by throwing an
error containing a connection string with a password in it and checking that the
response contains neither the password nor a stack frame
(`api-route.test.ts` → "hides an unexpected exception behind a generic message").

## Prompt injection

Repository content is untrusted data. The ingestion and retrieval layers never
promote retrieved text to an instruction, and retrieved blocks are delimited in
the answer prompt under a heading that says so. Repository code is never executed
and package scripts are never run.

Prior conversation turns are treated the same way: each is labelled as quoted
data before it reaches the model, so an injection attempt in an earlier message
is inert. The user's own question is placed **after** the excerpts, so untrusted
material is never the last thing the model reads.

The model is asked to cite sources by reference; the citation verifier, not the
model, decides whether a citation is real.

## Concurrency and integrity

- Index jobs are claimed atomically by `fn_claim_index_jobs` with a partial
  unique index, so a second index request reuses the running job rather than
  duplicating work.
- Streaming writes the assistant message once at completion and once on failure.
  `updateAssistantMessage` is scoped by both `id` and `session_id`, so a session
  cannot write to another's message even if it learns an id.
- **Fixed in Phase 6.** `files/content` rebuilt a whole file by concatenating
  every chunk's text. The chunker emits **overlapping** chunks by design, so the
  overlap was duplicated, which shifted every subsequent line number — a
  citation saying line 51 would have pointed at the wrong line. Reassembly now
  keys on the absolute line number (`src/server/ingestion/reassemble.ts`), and
  `reassemble.test.ts` asserts the rebuilt text is identical to the source.
  Reading the wrong key casing between the chunker (`startLine`) and the database
  (`start_line`) previously produced a one-line file with no error raised, so an
  unreadable start line now throws.

- **Fixed in Phase 7.** Merging overlapping chunks widened a block's declared
  range to the union while keeping only the winning chunk's text, so a citation
  could name lines 1-266 while its snippet came from 217-266 — a user clicking
  through would have landed 216 lines from the code the answer described. This
  is the exact failure the citation verifier exists to prevent, sitting in the
  merge that the verifier trusts. Merging now rebuilds the union text, and
  `context.test.ts` asserts a block's text is exactly the lines it declares.

- **Fixed in Phase 7.** `extractJson` stripped ``` fences _before_ parsing. The
  system prompt asks the model to show code snippets, so triple backticks
  legitimately appear inside JSON string values; the regex matched those and
  parsed the fragment between them, discarding correct answers as
  `PROVIDER_ERROR`. Strategies are now tried in order and each must parse.

## Known gaps

Distributed rate limiting is **done** - counting moved to Postgres. These are
the remainder, and they are **not** implemented:

- **Client IP is not recorded** unless `TRUSTED_PROXY_HEADERS` is on, so per-IP
  abuse investigation needs that flag or an edge-level limiter
- The GitHub webhook authenticates by HMAC only; the shared-secret rotation
  story is undocumented
- `FRONTEND_ORIGIN` has no automated check against the deployed origin
- Audit logging of authorization decisions is structured but not retained
