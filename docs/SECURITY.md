# Security

Scope: what is implemented in this repository today, and what is explicitly
**not** implemented yet. Items marked _planned_ are tracked in
`docs/DEPLOYMENT.md`.

## Secrets

| Rule                                       | Where it is enforced                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| No secret reaches the browser              | `src/server/config/env.ts` throws at module scope if imported where `window` exists; `src/server/db/supabase.ts` does the same |
| No secret reaches the browser (structural) | `src/server/core/route.ts` loads `http.ts` via dynamic `import()`, so route files have no static path to server modules        |
| Values are never logged                    | `src/server/core/logger.ts` redacts by key name and by token shape before serialization                                        |
| Values are never returned                  | No API response type includes a credential field; `github_connections` columns are never selected by any handler               |

Server secrets come from `process.env` in development and from platform
bindings in production. `setRuntimeEnv()` accepts the binding object in
`src/server.ts`, so a Cloudflare Workers deployment needs no `process.env`.

Verified against the production build: `grep` over `.output/public/**/*.js`
finds no reference to `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY`,
`service_role` or `Authorization: Bearer`.

## What is stored, and how

GitHub access tokens are encrypted with **AES-256-GCM** before insert
(`src/server/core/crypto.ts`), using a 32-byte key from `TOKEN_ENCRYPTION_KEY`.
A fresh 96-bit IV is generated per encryption. The key is never stored
alongside the ciphertext, and a wrong key fails closed with a generic error.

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
2. `Origin`, when present, is in the `FRONTEND_ORIGIN` allowlist
3. the custom `x-repochat-request` header — which forces a CORS preflight that
   only allowlisted origins receive

`src/start.ts` additionally installs TanStack Start's CSRF middleware for
server functions.

## CORS

Only origins in `FRONTEND_ORIGIN` receive `Access-Control-Allow-Origin`; any
other origin gets no CORS headers at all. Credentials are allowed only for an
allowlisted origin, and `Vary: Origin` is always set.

## Authorization

Repository-level authorization runs in three places (see
`docs/ARCHITECTURE.md`): the API layer, the database RPCs, and RLS. A
repository belonging to another session returns **404, not 403**, so the API
cannot be used to enumerate valid repository ids.

RLS is enabled **and forced** on every table with **no policies created**, so
`anon` and `authenticated` have no access. Only the service-role key, used only
from server code, bypasses it. The `webhook_events` and public-repository paths
are the only ones that must work without a session, and they carry their own
checks.

## Rate limiting

Per-route fixed-window limits, keyed by route + method + client address +
session, so one abusive client cannot consume another's budget. `GITHUB_*`,
indexing, search, chat and webhook endpoints have their own limits.

_Limitation:_ the counter is **in-process**. It is correct for a single Node
process and for one long-lived Worker isolate, but it is not a distributed
limiter — several isolates each get their own budget. **Planned:** move to a
shared store (see `docs/DEPLOYMENT.md`).

## Input handling

- JSON bodies are capped at 1 MB and rejected on `content-length` _and_ on
  actual size.
- Every payload is validated with zod; failures return a field-level code, never
  the offending value.
- Question length is capped by `MAX_QUESTION_CHARS`.
- Repository paths are normalized and validated before use, preventing traversal
  (enforced in the ingestion layer, Phase 3).
- **No arbitrary URL is ever fetched.** There is no clone-URL input anywhere in
  the API; repository sources are restricted to GitHub repository ids verified
  against the session.

## Errors

The error envelope is always:

```json
{ "error": { "code": "REPOSITORY_NOT_INDEXED", "message": "…", "request_id": "…" } }
```

`AppError` separates `message` (safe, shown to the user) from `logReason`
(operational detail, logged only). An unhandled exception produces a generic
message with no stack, no path and no provider payload. Covered by tests in
`src/server/core/http.test.ts`.

## Prompt injection

Repository content is untrusted data. The ingestion and retrieval layers never
promote retrieved text to an instruction, and retrieved blocks are delimited in
the answer prompt. Repository code is never executed and package scripts are
never run. The LLM adapter and prompts arrive in Phase 4.

## Known gaps

These are **not** implemented and must be closed before a multi-tenant launch:

- Distributed rate limiting (in-process counters only)
- CSRF on the webhook endpoint relies on HMAC signature validation only, which is
  correct, but the shared-secret rotation story is undocumented
- No security review of multi-tenant isolation has been performed
- `FRONTEND_ORIGIN` has no automated check against the deployed origin
- Audit logging of authorization decisions is structured but not retained
