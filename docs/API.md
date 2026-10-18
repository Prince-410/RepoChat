# API

Base path: `/api/v1`. All responses are JSON unless stated otherwise.

## Conventions

### Errors

Every failure uses one shape:

```json
{
  "error": {
    "code": "REPOSITORY_NOT_INDEXED",
    "message": "This repository has not been indexed yet.",
    "request_id": "8f2c…"
  }
}
```

`code` is stable and machine-readable; `message` is safe to show a user.
Stack traces, SQL, tokens and provider payloads are never included. The same
value is returned in the `x-request-id` response header and in the structured
log.

| Code                   | Status | Meaning                             |
| ---------------------- | ------ | ----------------------------------- |
| `BAD_REQUEST`          | 400    | Body could not be parsed            |
| `VALIDATION_FAILED`    | 422    | Payload failed zod validation       |
| `UNAUTHORIZED`         | 401    | Session required                    |
| `FORBIDDEN`            | 403    | Origin/CSRF check failed            |
| `NOT_FOUND`            | 404    | Absent, or owned by another session |
| `CONFLICT`             | 409    | Conflicts with current state        |
| `PAYLOAD_TOO_LARGE`    | 413    | Body exceeds 1 MB                   |
| `RATE_LIMITED`         | 429    | Includes `Retry-After`              |
| `CONFIG_INVALID`       | 500    | Server misconfigured                |
| `INTERNAL_ERROR`       | 500    | Unexpected; detail is logged only   |
| `PROVIDER_ERROR`       | 502    | LLM or embedding provider failed    |
| `PROVIDER_TIMEOUT`     | 504    | Provider timed out                  |
| `PROVIDER_UNAVAILABLE` | 503    | Provider unreachable                |

Domain codes: `REPOSITORY_NOT_INDEXED` (409), `REPOSITORY_STALE` (409),
`REPOSITORY_BUSY` (409), `JOB_NOT_FOUND` (404), `CHAT_NOT_FOUND` (404).

### Request headers

| Header                           | Required                                                                                                                                                  |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-repochat-request: 1`          | **Yes, on every mutating method.** Absent ⇒ `403`. Required because a custom header forces a CORS preflight, which a cross-site form post cannot trigger. |
| `content-type: application/json` | On requests with a body                                                                                                                                   |
| `x-request-id`                   | Optional. Honoured if 8–128 chars of `[A-Za-z0-9._-]`; otherwise replaced.                                                                                |

`GET`, `HEAD` and `OPTIONS` need no CSRF header.

### Authentication

An HTTP-only, SameSite=Lax signed cookie (`repochat_session`) set on first
contact. There is **no token to store, forward or revoke client-side**; cookies
are sent with `credentials: "include"`.

### Pagination

`?limit=` (1–100, default 25) and `?offset=`. Responses are
`{ items, limit, offset, total? }`.

---

## Health

### `GET /api/v1/health/live`

Liveness. Never touches the database, so a slow database cannot cause an
orchestrator to kill a healthy process.

```json
{ "status": "alive" }
```

### `GET /api/v1/health/ready`

Readiness for required dependencies.

- **503** when persistence is unreachable, or when configuration is invalid
- **200** otherwise, with `status: "ready"` or `"degraded"`

```json
{
  "status": "degraded",
  "database": "reachable",
  "features": {
    "answer_generation": false,
    "indexing": false,
    "github_private_repositories": false
  },
  "issues": [
    {
      "feature": "answer_generation",
      "variables": ["LLM_API_KEY"],
      "message": "Questions cannot be answered until an LLM credential is set."
    }
  ],
  "request_id": "…"
}
```

`issues` names the **variables** that are missing, never their values, so this
endpoint is safe to expose and to paste into a bug report. It is the fastest way
to find out which credential to set.

---

## Implemented so far

| Method   | Path                                      | Phase   |
| -------- | ----------------------------------------- | ------- |
| `GET`    | `/api/v1/health/live`                     | 1 ✅    |
| `GET`    | `/api/v1/health/ready`                    | 1 ✅    |
| `GET`    | `/api/v1/github/status`                   | 2 ✅    |
| `GET`    | `/api/v1/github/connect`                  | 2 ✅    |
| `GET`    | `/api/v1/github/callback`                 | 2 ✅    |
| `GET`    | `/api/v1/github/repositories`             | 2 ✅    |
| `POST`   | `/api/v1/github/disconnect`               | 2 ✅    |
| `GET`    | `/api/v1/repositories`                    | 2 ✅    |
| `POST`   | `/api/v1/repositories`                    | 2 ✅    |
| `POST`   | `/api/v1/repositories/demo`               | 2 ✅    |
| `GET`    | `/api/v1/repositories/{id}`               | 2 ✅    |
| `DELETE` | `/api/v1/repositories/{id}`               | 2 ✅    |
| `GET`    | `/api/v1/repositories/{id}/branches`      | 2 ✅    |
| `GET`    | `/api/v1/repositories/{id}/stats`         | 3       |
| `POST`   | `/api/v1/repositories/{id}/index`         | 3       |
| `POST`   | `/api/v1/repositories/{id}/sync`          | 3       |
| `GET`    | `/api/v1/repositories/{id}/jobs/{job_id}` | 3       |
| `GET`    | `/api/v1/repositories/{id}/files/tree`    | 3       |
| `GET`    | `/api/v1/repositories/{id}/files/content` | 3       |
| `GET`    | `/api/v1/repositories/{id}/search`        | 3       |
| `POST`   | `/api/v1/chats`                           | 5       |
| `GET`    | `/api/v1/chats`                           | 5       |
| `GET`    | `/api/v1/chats/{id}`                      | 5       |
| `PATCH`  | `/api/v1/chats/{id}`                      | 5       |
| `DELETE` | `/api/v1/chats/{id}`                      | 5       |
| `GET`    | `/api/v1/chats/{id}/messages`             | 5       |
| `POST`   | `/api/v1/chats/message/stream`            | 5 (SSE) |
| `POST`   | `/api/v1/ask`                             | 4       |
| `POST`   | `/api/v1/repositories/action`             | 5       |
| `POST`   | `/api/v1/github/webhook`                  | 7       |
| `POST`   | `/api/v1/internal/jobs/tick`              | 3       |

---

## GitHub

### `GET /api/v1/github/status`

```json
{
  "connected": false,
  "login": null,
  "oauth_configured": true,
  "connect_url": "https://app.example.com/api/v1/github/connect"
}
```

`oauth_configured: false` means `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` are
absent. The public demo repository still works in that state; the UI must report
that rather than a fake "connected".

### `GET /api/v1/github/connect`

302 to GitHub. Sets a 10-minute, HttpOnly, SameSite=Lax, signed cookie
(`repochat_oauth_state`) holding a random state and, when PKCE is enabled, the
code verifier. Accepts `?returnTo=`; only same-origin paths are honoured —
`//host` and absolute URLs are discarded.

### `GET /api/v1/github/callback`

The order is the security property:

1. `error` from the provider → redirect to the app with a reason
2. **validate `state` against the signed cookie** — constant-time compare, TTL
   enforced, a missing cookie treated exactly like a mismatch
3. exchange the code server-side only
4. confirm the token identifies an account (`GET /user`)
5. encrypt the token, then store it and upgrade the session
6. 302 to the validated `returnTo`, clearing the state cookie

Any failure redirects to `/chat?github=error&reason=…&message=…` rather than
rendering an error page, because the user arrives here from GitHub.

### `GET /api/v1/github/repositories`

Repositories the connected account can see, for the picker. Returns
`GITHUB_PERMISSION_DENIED` when not connected — **not** an empty list, which
would read as "you have no repositories".

### `POST /api/v1/github/disconnect`

Deletes the credential. Repositories and chats survive because they belong to
the session; **private** repositories are deleted, because the permission to
hold their content has been withdrawn. Cascades to chunks and embeddings.

### `POST /api/v1/repositories`

```jsonc
{ "owner": "pallets", "repo": "flask" }   // or
{ "github_repo_id": 214587193 }
```

GitHub is consulted before anything is stored, so a repository the caller cannot
read is never registered. Idempotent on `(session_id, github_repo_id)`. An
identifier that fails validation returns **400**, not 500 — a bad identifier is
the caller's mistake, and a 500 would wrongly suggest the endpoint is broken.

### `POST /api/v1/repositories/demo`

Registers `GITHUB_DEMO_REPO` through the **unauthenticated** GitHub API, so it
works with no credential at all. Idempotent. Rejects a private or archived demo
repository.

### `GET /api/v1/repositories/{id}/branches`

Re-confirms access against GitHub on every call. Public repositories are read
without a token; a private one requires one. A repository that turned private
after registration therefore starts failing immediately rather than serving
stale content.

### Authorization

A repository owned by another session returns **404**, never 403, so the API
cannot be used to enumerate valid repository ids. Asserted by
`npm run smoke:api`.

---

Streamed endpoints return `text/event-stream`. Each frame is a `data:` line
containing one JSON object discriminated by `type`. Comments (`:` lines) are
keep-alives.

### `POST /api/v1/chats/message/stream` (Phase 5)

```jsonc
{ "chat_id": "…", "repository_id": "…", "question": "How is auth implemented?" }
```

Event sequence, in order:

```jsonc
{ "type": "start", "request_id": "…", "user_message_id": "…", "assistant_message_id": "…" }
{ "type": "status", "stage": "retrieval", "detail": "Searching 3 files" }
{ "type": "delta", "text": "Auth is handled " }
{ "type": "delta", "text": "in `app/auth.py`." }
{ "type": "final", "message_id": "…", "answer": { /* see below */ }, "evidence": { "label": "strong", "value": 0.81, "basis": "hybrid_retrieval" } }
{ "type": "done" }
```

On failure, `error` is emitted and the stream ends without `done`:

```jsonc
{ "type": "error", "code": "PROVIDER_TIMEOUT", "message": "The model provider timed out." }
```

Guarantees:

- A stream that disconnects before `final` is persisted as `interrupted`, never
  as a complete answer.
- `evidence` describes **retrieval relevance only** — it is not a probability
  that the answer is correct, and the UI labels it accordingly. It is `null`
  when the question could not be answered from the index.
- Every citation in `final` has been verified against the indexed snapshot at
  the referenced commit before the event was sent.

### Answer shape

```jsonc
{
  "answer": "Authentication is handled by …",
  "citations": [
    {
      "path": "app/api/auth.py",
      "start_line": 12,
      "end_line": 24,
      "commit_sha": "a1b2c3…",
      "language": "python",
      "description": "Login and token issuance",
      "snippet": "@router.post(\"login\")\n…",
    },
  ],
  "related_files": ["app/core/security.py"],
  "follow_up_questions": ["Where is the token validated?"],
  "insufficient_evidence": false,
  "model": "gpt-4o-mini",
  "provider": "openai",
  "commit_sha": "a1b2c3…",
  "latency_ms": 1840,
}
```

`insufficient_evidence: true` means the answer states plainly that the index
does not cover the question. It is not an error.

### Cancelling

Abort the fetch with an `AbortSignal`. The server stops generation and marks the
assistant message `interrupted`. The client raises `ApiError` with code
`ABORTED`, which is how the UI distinguishes "stopped by the user" from a
failure.

---

## Client

`src/lib/api/client.ts` wraps every endpoint above and is the only module the UI
should import to reach the backend. It handles base-URL resolution, the CSRF
header, typed error parsing, cancellation and SSE decoding.
