# Architecture

## Shape

RepoChat is a **single TypeScript service**. There is no separate API process, no
second language, and no second deployment.

```text
                    ┌──────────────────────────────────────────┐
  browser  ───────► │  TanStack Start (Nitro)                  │
                    │                                          │
                    │  /                 UI (React 19)         │
                    │  /chat             workspace             │
                    │  /api/v1/**        server routes          │
                    │                                          │
                    │  src/server/       config, db, services   │
                    └───────────────┬──────────────────────────┘
                                    │ PostgREST over HTTPS
                    ┌───────────────▼──────────────────────────┐
                    │  Supabase Postgres + pgvector            │
                    │  sessions · repositories · index_jobs    │
                    │  code_files · code_chunks (embedding)     │
                    │  chats · messages · diagnostics          │
                    └──────────────────────────────────────────┘

                    ┌──────────────────────────────────────────┐
                    │  GitHub REST API      (fetch, no clone)  │
                    │  LLM / embeddings     (OpenAI-compatible) │
                    └──────────────────────────────────────────┘
```

## Why this shape

The starting point was a TanStack Start app whose entire backend surface was a
single placeholder module, `src/lib/mock-data.ts` — hard-coded repositories,
chats, answers and citations, served by `setTimeout` in the route files. It has
been deleted. What it sat on top of already provided three things the spec asks
a backend to provide, so a second service would have been pure duplication:

- a **server runtime** (Nitro) with request middleware and a CSRF layer already
  installed in `src/start.ts`
- **file-based API routes** in the same directory as the UI routes
- **one language and one build** for client, server and shared types

Rule 3 of the brief ("prefer the smallest compatible architecture") points the
same way. The reference architecture in the brief (`backend/` with FastAPI,
Redis and Celery) is documented in `docs/DEPLOYMENT.md` as the escalation path
if repository size or indexing throughput ever outgrows a single service.

### Notable consequence

The default Nitro target is **Cloudflare Workers**. That rules out raw TCP, so
the database is reached over HTTPS through PostgREST
(`@supabase/postgrest-js`) rather than a socket driver. That choice is also why
the client is `@supabase/postgrest-js` and not `@supabase/supabase-js`: the
auth, realtime and storage clients are never used and would have added ~580 KB
to the server bundle for nothing.

## Layers

```text
src/
├─ routes/
│  ├─ index.tsx, chat.tsx          UI (unchanged visual design)
│  └─ api/v1/**/*.ts               server routes - thin, no logic
├─ lib/api/
│  ├─ types.ts                     shared contract (type-only, no runtime cost)
│  └─ client.ts                    the one place the UI talks to the server
└─ server/                         server-only, never in the browser bundle
   ├─ config/env.ts                zod validation, runtime bindings, readiness
   ├─ core/
   │  ├─ errors.ts                 error taxonomy + the response envelope
   │  ├─ http.ts                   apiRoute(): the single request pipeline
   │  ├─ route.ts                  defineRoute(): the only route-facing import
   │  ├─ session.ts                signed guest-session cookie
   │  ├─ crypto.ts                 AES-GCM, HMAC, webhook signatures
   │  ├─ logger.ts                 structured logs + secret redaction
   │  └─ rate-limit.ts             fixed-window limiter
   └─ db/
      ├─ supabase.ts               PostgREST client
      └─ migrations/*.sql          schema, RPCs, RLS
```

### The one unusual file

`src/server/core/route.ts` exists because a route file lives in the same
directory as UI routes, so a static import of `./http` would put secret-reading
code in the browser's import graph. That currently works only because the
bundler dead-code-eliminates `server.handlers` before following imports - a
bundler-dependent guarantee.

`defineRoute()` loads `http.ts` with a **dynamic** `import()`, so a route file
has no static path to any server-only module. The guarantee becomes structural.
`src/test/app-routing.test.tsx` imports the whole route tree in jsdom and would
fail loudly if this regressed.

## Request pipeline

Every `/api/**` request passes through `apiRoute()` in `src/server/core/http.ts`:

```text
request
  → correlation id (honours an inbound x-request-id)
  → CORS allowlist + security headers
  → same-origin assertion   (mutating methods only)
  → session resolution      (signed HTTP-only cookie)
  → rate limiting           (per route + client + session)
  → handler
  → error boundary          (always the documented error envelope)
  → structured log          (status + latency + safe error code)
```

Handlers never build error responses themselves and never choose status codes
by hand.

## Authorization

Three independent layers, because any one can be bypassed in some deployment:

1. **API layer** — every repository-scoped handler calls
   `assertRepositoryOwnership(sessionId, repositoryId)` before doing any work.
   A repository owned by another session returns `404`, not `403`, so the API
   cannot be used to probe which ids are real.
2. **Database layer** — the RPCs in `migrations/0001_init.sql`
   (`fn_match_chunks`, `fn_search_chunks_lexical`, `fn_claim_index_jobs`) take
   `p_session_id` and filter on it. A caller who reached a function directly
   still cannot read another session's chunks.
3. **RLS** — enabled and _forced_ on every table with no policies, so the
   `anon` and `authenticated` roles have no access at all. Only the service-role
   key, used exclusively from server code, can read anything.

## Data model

```text
app_sessions ──< github_connections
      │
      ├──< repositories ──< index_jobs          (the ingestion queue)
      │         ├──< code_files ──< code_chunks  (embedding + tsvector)
      │
      ├──< chats ──< messages
      └──< retrieval_diagnostics
```

Two decisions worth calling out:

- **`code_files` is unique on `(repository_id, branch, path)`**, not on commit.
  The row holds the _active_ snapshot; `content_hash` stores the git blob SHA,
  so an incremental sync compares it with the tree entry and reuses an unchanged
  file's chunks without downloading it. Reused rows are stamped with the new
  commit before the snapshot totals are read, and a path that disappears is
  deleted rather than superseded. This matches the brief's "remove deleted
  files/chunks from active indexes".
- **`code_chunks.search_vector` is a stored generated column** using the
  `simple` text-search configuration. English stemming would mangle identifiers
  like `get_user_by_id`, so it is deliberately disabled.

## Retrieval

Hybrid, implemented as two RPCs that the API fuses:

- `fn_match_chunks` — cosine distance over `vector(1536)`, HNSW-indexed
- `fn_search_chunks_lexical` — `ts_rank_cd` over the GIN-indexed tsvector

Both return the same row shape so fusion is a merge on a single normalized
score. Retrieval is always filtered by `(repository, branch, commit_sha)`, which
is why the composite index on those three columns is the hot path.

## Background indexing

Indexing never runs inside a chat request. `index_jobs` rows are claimed
atomically with `for update skip locked`, so several workers can drain the queue
without double-processing. A partial unique index
(`where status in ('queued','running')`) makes a double-click on "Sync" a
no-op at the database level rather than a race in application code.

Claiming only sees `queued` rows, so a worker that dies mid-job would strand its
`running` row forever. Each tick calls `fn_fail_stale_jobs` first to requeue
jobs whose heartbeat expired. Progress writes refresh `locked_at`, which makes
that write the heartbeat: a legitimately long index is not requeued and run
twice just because it takes longer than the stale threshold.

- **Development**: the runner starts lazily in-process.
- **Production on Workers**: set `INDEX_WORKER_ENABLED=false` and call
  `POST /api/v1/internal/jobs/tick` from a cron trigger. See
  `docs/DEPLOYMENT.md`.

## Untrusted input

Repository content is data, never instructions. A repository's README, comments
or source may contain text that looks like a system prompt; the ingestion and
retrieval layers treat every retrieved string as an opaque value to be quoted,
and the answer prompt delimits it explicitly. No repository code is ever
executed, and no install script is ever run.

Prior conversation turns are treated the same way: each is labelled as quoted
data before it reaches the model, so an injection attempt in an earlier message
is inert rather than being re-read as an instruction.

## Answer streaming

`streamAnswer` returns a `ReadableStream` that emits `start → status → delta* →
final → done`, or `error` without `done`.

Three decisions matter:

**Ownership is checked before the headers are sent.** Once a stream starts the
status is fixed at 200. Doing the check inside the stream would mean a foreign
chat id came back as a 200 whose body contained an error event —
indistinguishable from a failure part-way through a real answer. `streamAnswer`
loads the chat and repository, checks the chat's repository and branch against
the one actually indexed, and returns a normal error envelope for a mismatch.

**An interrupted stream is never saved as a complete answer.** On any failure the
assistant message is written with `status: "interrupted"` or `"failed"` and
`content: null`, leaving `answer` null. Deltas are persistence-ineligible: they
are raw JSON progress output, and keeping them would make a truncated response
look like a finished answer. A UI that reopens the chat later must be able to
tell "this is the answer" from "this got cut off".

**Deltas are not the answer.** `delta` frames carry the model's raw output, which
is JSON, and exist only so the UI can show progress. What gets stored and
rendered is always the parsed, citation-verified result from `final`.

When retrieval returns no code blocks at all, **no model call is made**: the
stream emits `final` with `insufficient_evidence: true` and an empty citation
array. Asking the model anyway would invite it to describe code it was never
shown.

## The UI

The Lovable design is kept deliberately. What changed is the data behind it.

- `src/components/chat/ChatPage.tsx` is the workspace; `src/routes/chat.tsx` is
  route registration and metadata only, so the page can be tested without
  mounting the router.
- Repositories, branches, chat history and index statistics come from the API.
- "Stop" aborts the request; the server records the message as interrupted
  rather than saving half an answer as if it were finished.
- The badge that used to read "94% confidence" now shows an **evidence score**,
  with a tooltip saying in words that it measures how well the retrieved code
  matched the question and is _not_ a probability that the answer is correct. A
  number sitting next to an answer is read as a guarantee; this one is labelled
  as what it actually is, and is `none` when there was no retrieval at all.
- The landing page's preview panel illustrates the answer _format_ and says so,
  in the UI and to assistive technology. A landing page has no index to read, so
  there is nothing truthful to show; the previous version rendered a fabricated
  answer for a repository that does not exist.

Overlapping chunks are merged rather than sent twice. **The merged text is
rebuilt from the union range**, not taken from the winning chunk: widening the
range while keeping one chunk's text produces a block that claims one range and
contains another, and the citation verifier copies both fields straight through.
That produced citations naming lines 1-266 with a snippet from 217-266 - a user
clicking through would have landed 216 lines from the code the answer described.
The invariant, asserted in `context.test.ts`, is that a block's text is exactly
the lines it declares.

Model output is parsed by trying strategies in order - whole string, widest
fenced block, prose slice - and **each must actually parse**. Parsing has to come
first because the system prompt asks the model to show code snippets, so triple
backticks legitimately appear inside JSON string values; a fence-stripping regex
applied first matches those and discards a correct answer.

Repository text is never injected as HTML. Code is rendered as text, and inline
`backtick` spans become `<code>` elements via string splitting, not `innerHTML`.
