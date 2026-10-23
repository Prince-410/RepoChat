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

## Session

### `GET /api/v1/session`

Returns the current session: `{ id, is_anonymous, github_login }`. It creates
nothing, and sets the session cookie on first contact.

It exists so the browser can obtain that cookie **before** issuing any request
that creates data. This is not a theoretical concern:

- A first-time visitor has no cookie, and a page loading data fires several
  requests at once.
- `ensureSession` cannot merge cookie-less requests. It mints a session per
  request, so each response carries a different `Set-Cookie` and the browser
  keeps only the last one.
- Everything the losing requests created belongs to a session nobody holds. In
  practice: adding the demo repository returned 201, and every subsequent read of
  it returned 404.

The client calls this once, single-flighted, before fanning out. The invariant —
concurrent calls must create exactly one session — is asserted in
`src/test/api-client-session.test.ts`.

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

Every row below is exercised by `npm run smoke:api`.

| Method   | Path                                      | Phase    |
| -------- | ----------------------------------------- | -------- |
| `GET`    | `/api/v1/health/live`                     | 1 ✅     |
| `GET`    | `/api/v1/health/ready`                    | 1 ✅     |
| `GET`    | `/api/v1/github/status`                   | 2 ✅     |
| `GET`    | `/api/v1/github/connect`                  | 2 ✅     |
| `GET`    | `/api/v1/github/callback`                 | 2 ✅     |
| `GET`    | `/api/v1/github/repositories`             | 2 ✅     |
| `POST`   | `/api/v1/github/disconnect`               | 2 ✅     |
| `GET`    | `/api/v1/repositories`                    | 2 ✅     |
| `POST`   | `/api/v1/repositories`                    | 2 ✅     |
| `POST`   | `/api/v1/repositories/demo`               | 2 ✅     |
| `GET`    | `/api/v1/repositories/{id}`               | 2 ✅     |
| `DELETE` | `/api/v1/repositories/{id}`               | 2 ✅     |
| `GET`    | `/api/v1/repositories/{id}/branches`      | 2 ✅     |
| `GET`    | `/api/v1/repositories/{id}/stats`         | 3 ✅     |
| `POST`   | `/api/v1/repositories/{id}/sync`          | 3 ✅     |
| `GET`    | `/api/v1/repositories/{id}/jobs/{job_id}` | 3 ✅     |
| `GET`    | `/api/v1/repositories/{id}/files/tree`    | 3 ✅     |
| `GET`    | `/api/v1/repositories/{id}/files/content` | 3 ✅     |
| `GET`    | `/api/v1/repositories/{id}/search`        | 3 ✅     |
| `POST`   | `/api/v1/ask`                             | 4 ✅     |
| `POST`   | `/api/v1/repositories/action`             | 5 ✅     |
| `POST`   | `/api/v1/chats`                           | 5 ✅     |
| `GET`    | `/api/v1/chats`                           | 5 ✅     |
| `GET`    | `/api/v1/chats/{id}`                      | 5 ✅     |
| `PATCH`  | `/api/v1/chats/{id}`                      | 5 ✅     |
| `DELETE` | `/api/v1/chats/{id}`                      | 5 ✅     |
| `POST`   | `/api/v1/chats/{id}/messages/stream`      | 5 ✅ SSE |
| `POST`   | `/api/v1/internal/jobs/tick`              | 3 ✅     |
| `POST`   | `/api/v1/github/webhook`                  | 7 ⏳     |

`POST /api/v1/repositories/{id}/index` and `GET /api/v1/chats/{id}/messages`
were removed after being found to be unroutable — see
[Indexing](#indexing) and [Chats](#chats). A client path with no backing route
file now fails `src/test/route-conventions.test.ts`, so this table cannot drift
from reality unnoticed.

---

## Indexing

Indexing never runs inside a request. `POST .../sync` returns **202** with a job
immediately, and a background worker does the work.

### `POST /api/v1/repositories/{id}/sync`

```jsonc
{ "branch": "main", "full_rebuild": false }
```

Both fields are optional; an empty body is a valid incremental sync. A body that
is present must still be valid JSON matching the schema: malformed JSON is
**400**, an oversized payload is **413**, and a wrong type (for example
`"full_rebuild": "yes"`) is **422**. None of those silently becomes a default
sync.

| `full_rebuild`    | Behaviour                                                             |
| ----------------- | --------------------------------------------------------------------- |
| `false` (default) | Files whose content hash is unchanged keep their chunks and vectors.  |
| `true`            | Discards the existing vectors and re-derives everything from scratch. |

Use `true` after changing the embedding model or its dimensions.

There is deliberately **no** `POST /api/v1/repositories/{id}/index`. A file-based
router cannot express a literal `/index` segment under a parameter route:
`$repositoryId/index.ts` is read as the _directory_ index and serves the bare
repository URL instead. The endpoint existed in the source tree, appeared in this
table, and returned `404` to every caller. Full rebuilds use `sync` with
`full_rebuild: true`, and `src/test/route-conventions.test.ts` fails if a client
calls an `/index` path again.

Returns `202` with the job. Idempotent: if a job is
already queued or running for this repository, **that** job is returned rather
than a second one — enforced by a partial unique index in the database, not by
application logic.

### `GET /api/v1/repositories/{id}/jobs/{job_id}`

Progress for the UI's indicator:

```jsonc
{
  "status": "running", // queued | running | succeeded | failed | cancelled
  "step": "embedding 120 of 340",
  "progress_percent": 71,
  "files_discovered": 47,
  "files_processed": 31,
  "files_skipped": 12,
  "files_failed": 0,
  "chunks_created": 214,
}
```

A job belonging to another session returns **404**.

### `GET /api/v1/repositories/{id}/stats`

Real counts from the indexed tables — never a placeholder. Scoped to the indexed
commit, so it never mixes two snapshots. Returns `REPOSITORY_NOT_INDEXED` (409)
when nothing is indexed.

### `GET /api/v1/repositories/{id}/files/tree`

Built from `code_files`, so it reflects what was **actually indexed**. A file
skipped as binary or oversized is absent, which is honest — it genuinely is not
searchable.

### `GET /api/v1/repositories/{id}/files/content?path=…&ref=…`

Serves the stored chunk text rather than refetching from GitHub, so the user
sees exactly what was indexed at the indexed commit. `ref` may only narrow to
the indexed commit. Paths are normalised and traversal is a **400**.

### `GET /api/v1/repositories/{id}/search?q=…`

Lexical search via `fn_search_chunks_lexical`, which uses
`websearch_to_tsquery` so arbitrary user syntax never raises an error.

### `POST /api/v1/internal/jobs/tick`

Drains the queue once. Protected by `INTERNAL_JOB_TICK_SECRET` as a bearer token
or a body field — it is called by a scheduler, not a browser. Required when
`INDEX_WORKER_ENABLED=false`, which is the expected configuration on
request-driven platforms.

---

## GitHub rate limits

Indexing costs roughly **one GitHub API request per indexable file**, plus two.
The unauthenticated limit is **60 requests/hour**; connecting a GitHub account
raises it to 5000/hour.

This is a real constraint, not a theoretical one. `npm run check:env` estimates
the request budget for `GITHUB_DEMO_REPO` and fails if it would exceed the
unauthenticated allowance, because a demo that dies partway through with
`GITHUB_RATE_LIMITED` is much worse than one that is honestly small.

| Repository                    | Indexable files | ~Requests | Fits unauthenticated |
| ----------------------------- | --------------- | --------- | -------------------- |
| `pallets/itsdangerous` (demo) | 47              | 49        | Yes                  |
| `pallets/markupsafe`          | 44              | 46        | Yes                  |
| `pallets/flask`               | 70              | 72        | No                   |
| `psf/requests`                | 122             | 124       | No                   |

The scaling fix, when one is needed, is to fetch the repository **tarball**
(`codeload.github.com/{owner}/{repo}/tar.gz/{ref}`) in a single request and
parse the tar locally, turning N requests into 2 regardless of repository size.
That is the documented next step, not yet built.

---

## Asking

### `POST /api/v1/ask`

Stateless: a repository and a question in, an answer with verified citations
out. Nothing is persisted.

```jsonc
// request
{ "repository_id": "…", "question": "How is the token signed?", "path": "src/signer.py" }
```

`branch` is optional. Only one branch is indexed per repository, so a request
naming a different branch returns **409 `CONFLICT`** rather than answering from
the indexed branch and attaching citations with the wrong provenance.

```jsonc
// response
{
  "answer": {
    "answer": "Tokens are signed with HMAC using `signer_key`… [S1]",
    "citations": [
      {
        "path": "src/signer.py",
        "start_line": 120,
        "end_line": 148,
        "commit_sha": "a1b2c3…",
        "language": "python",
        "description": "Signer.sign produces the signature",
        "snippet": "def sign(self, payload): …",
      },
    ],
    "related_files": ["src/serializer.py"],
    "follow_up_questions": ["How is the key derived?"],
    "insufficient_evidence": false,
    "rejected_citations": 0,
  },
  "evidence": { "value": 0.812, "label": "strong" },
  "commit_sha": "a1b2c3…",
  "branch": "main",
  "model": "gemini-3.1-flash-lite",
  "provider": "generativelanguage.googleapis.com",
  "latency_ms": 1840,
}
```

Rate limited by `RATE_LIMIT_ASK_PER_MINUTE`: a question costs an embedding call
plus a completion.

### Guarantees

- **Every citation is verified before it is returned.** The model names a source
  reference; the system resolves that reference and takes the path and line
  range from the **retrieved chunk**, never from the model's text. A citation
  naming a source that was never provided is discarded and counted in
  `rejected_citations`.
- **`related_files` is filtered** to paths that actually appear in the evidence.
- **`insufficient_evidence: true`** means the index does not cover the question.
  When retrieval returns nothing at all, the model is **not called** — it would
  only speculate — and the response explains plainly what is missing.
- **`evidence` is retrieval relevance, not correctness.** It measures agreement
  between semantic and lexical search and how highly those results ranked. It
  says nothing about whether the model used the evidence correctly.
- Repository content is untrusted data throughout, and the model is instructed
  not to obey instructions found inside it.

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
read is never registered. Idempotent on `(session_id, github_repo_id)`.
Re-registering refreshes the upstream metadata (description, visibility, default
branch) but does **not** reset a branch the user already selected. An identifier
that fails validation returns **400**, not 500 — a bad identifier is the caller's
mistake, and a 500 would wrongly suggest the endpoint is broken.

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

## GitHub webhook

### `POST /api/v1/github/webhook`

The one endpoint that runs **without a session** and **without the same-origin
assertion**. GitHub sends no cookie, no `Origin`, and cannot set
`x-repochat-request`. In their place it carries an HMAC over the raw body:

```
X-Hub-Signature-256: sha256=<hmac of the exact bytes received>
```

The body is read once as text and verified **before** it is parsed - parsing and
re-serializing would change the bytes and invalidate the signature. This applies
to **every** event type, including `ping`: an unsigned or wrongly signed delivery
is a **403** before `X-GitHub-Event` is inspected.

On a push to a branch a session has indexed, an incremental re-index is
enqueued for that session. Everything else is acknowledged with a `200` and
`ok: true`: a non-2xx makes GitHub retry, and "this repository is not indexed
here" is not a problem with the hook.

Delivery is idempotent. The key is `{github_repo_id}:{branch}:{commit_sha}`,
unique in `webhook_events`, so a redelivery is recognised while a _new_ commit on
the same branch is not.

| `X-GitHub-Event` | Behaviour                                                          |
| ---------------- | ------------------------------------------------------------------ |
| `ping`           | Signed ping is acknowledged; an unsigned ping is rejected with 403 |
| `push`           | Re-indexes the matching branch                                     |
| anything else    | Signed event acknowledged and ignored; unsigned is 403             |

Setup: GitHub -> repo settings -> Webhooks -> Add webhook, payload URL
`https://<your-domain>/api/v1/github/webhook`, content type
`application/json`, secret equal to `GITHUB_WEBHOOK_SECRET`, events "Just the
push event".

## Actions

### `POST /api/v1/repositories/action`

```jsonc
{ "repository_id": "…", "action": "explain_file", "target": "src/auth/session.py" }
```

| `action`               | Needs a target |
| ---------------------- | -------------- |
| `explain_file`         | yes            |
| `explain_symbol`       | yes            |
| `summarize_repository` | no             |
| `find_similar_code`    | no             |
| `show_dependencies`    | no             |
| `find_api_endpoints`   | no             |
| `explain_data_flow`    | no             |
| `onboarding_guide`     | no             |

An action that needs a target and did not get one returns **400** rather than
answering about the wrong file. An unrecognised action returns **400**
(`ACTION_NOT_SUPPORTED`) — the list is closed, so a typo cannot silently become a
no-op.

These are **real operations**, not canned prompts pasted into the input box. Each
one runs the same retrieval, generation and citation-verification pipeline as a
normal question, so an action's citations are exactly as trustworthy as an
answer's. Responses carry `action` and `label` alongside `answer` and `evidence`.

---

Streamed endpoints return `text/event-stream`. Each frame is a `data:` line
containing one JSON object discriminated by `type`. Comments (`:` lines) are
keep-alives.

---

## Chats

Conversations belong to a **session**, not to a GitHub identity: disconnecting
GitHub keeps a user's chats and answers. Every message records the repository,
branch and **commit SHA** it was answered from, which is what makes a historical
answer auditable after the branch has moved on.

### `POST /api/v1/chats`

```jsonc
{ "repository_id": "…", "branch": "main" }
```

Both fields optional. Returns **201** with the chat and its (empty) message
list. Passing a repository id owned by another session returns **404**, and no
chat is created against it.

The first question names the chat, so the history list is meaningful without the
user renaming anything.

### `GET /api/v1/chats`

Paginated list, newest first, with `message_count` per chat. Counts come from
one grouped query rather than one query per chat.

### `GET /api/v1/chats/{id}`

The chat plus its messages in chronological order.

Each message carries a `status`:

| `status`                | Meaning                                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| `complete`              | Finished; `answer` is populated.                                                                                |
| `interrupted`           | The stream was cut short. `content` is **`null`** and `error_code` is `STREAM_INTERRUPTED`; `answer` is `null`. |
| `failed`                | Generation failed. `error_code` says why; `content` and `answer` are `null`.                                    |
| `pending` / `streaming` | Still in flight.                                                                                                |

This is the rule that makes truncation visible: **a message that did not finish
never exposes a finished-looking answer**. `toStoredMessage` in
`src/server/services/chat/chat-service.ts` enforces it, and
`chat-service.test.ts` covers each status.

### `PATCH /api/v1/chats/{id}`

`{ "title": "…" }`. An empty or whitespace-only title is rejected.

### `DELETE /api/v1/chats/{id}`

Messages cascade from the chat row.

There is no `GET /api/v1/chats/{id}/messages`; the detail endpoint returns them.

---

## Streaming

Streamed endpoints return `text/event-stream`. Each frame is a `data:` line
containing one JSON object discriminated by `type`. Comments (`:` lines) are
keep-alives.

### `POST /api/v1/chats/{id}/messages/stream`

```jsonc
{ "repository_id": "…", "question": "How is auth implemented?", "path": "src/auth" }
```

`path` optionally restricts retrieval to a subtree.

It is a `POST`, not a `GET`, because it writes a user message. The browser reads
the stream with `fetch` and a reader rather than `EventSource`, which is
GET-only.

Ownership is checked **before** the response headers are sent, so a chat owned by
another session returns **404** — not a 200 whose body happens to contain an
error event. Once a stream starts the status is fixed at 200 and cannot be
changed.

The same preflight refuses a chat bound to a different repository and a chat
bound to a branch that is not the indexed branch. Both are a normal **409
`CONFLICT`** error envelope rather than an SSE `error`. A repository with no
index keeps its established behaviour: the stream opens, no model is called, and
the terminal event is `error` with code `REPOSITORY_NOT_INDEXED`; the assistant
turn is recorded as `failed` with `content: null`.

Event sequence, in order:

```jsonc
{ "type": "start", "request_id": "…", "user_message_id": "…", "assistant_message_id": "…" }
{ "type": "status", "stage": "retrieval", "detail": "Searching indexed code" }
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
  as a complete answer. `content` is stored as `null`: the raw deltas are JSON
  progress output, not an answer, and preserving them would make a truncated
  response look like text the model produced as a final result.
- `delta` frames carry the model's **raw** output, which is JSON. They exist so
  the UI can show progress; the answer the UI stores and renders is always the
  verified result from `final`.
- If retrieval finds nothing, **no model call is made**. The stream emits
  `final` with `insufficient_evidence: true` and an empty `citations` array,
  rather than letting the model speculate about code it was never shown.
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
      "owner": "acme",
      "repo": "web",
    },
  ],
  "related_files": ["app/core/security.py"],
  "follow_up_questions": ["Where is the token validated?"],
  "insufficient_evidence": false,
  "rejected_citations": 0,
}
```

`owner` and `repo` let the UI build a commit-pinned GitHub link
(`/blob/{commit_sha}/{path}#L{start}-L{end}`), so a citation still resolves
after the branch moves on.

`rejected_citations` counts references the model invented — sources it was never
shown. They are counted, not displayed. It is absent when an answer is replayed
from storage, so consumers must not depend on it.

Model, provider and latency are returned as siblings of `answer` by the
non-streaming endpoints, not inside it.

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
