# RepoChat

Ask questions about a GitHub repository and get answers that cite the exact
files and line numbers they came from.

> **Status: Phases 0â€“3 of 7.** The backend is real and running end to end for
> health, GitHub connection, repository registration, indexing and code search.
> **The Lovable UI is unchanged and still placeholder content** â€” see _Progress_.

## Built with

- TanStack Start v1 (React 19, Vite) â€” UI **and** API in one service
- TypeScript 5.8, Tailwind CSS v4, shadcn/ui
- Supabase Postgres + pgvector
- GitHub REST API, Google AI Studio (or any OpenAI-compatible provider)
- Vitest

## Quick start

```sh
npm install
cp .env.example .env      # fill in SUPABASE_*, SESSION_SECRET, provider keys
npm run db:migrate        # apply src/server/db/migrations/*.sql
npm run check:env         # verify every credential actually works
npm run dev               # http://localhost:8080
```

`check:env` makes real provider calls rather than only checking that keys are
present, which is how you catch a base URL that returns a sign-in page with
HTTP 200. Run it whenever a request fails mysteriously.

Full setup, migrations, OAuth and deployment: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

## Scripts

| Command                  | What it does                                         |
| ------------------------ | ---------------------------------------------------- |
| `npm run dev`            | Start the dev server                                 |
| `npm run build`          | Production build (client + server)                   |
| `npm run preview`        | Serve the production build                           |
| `npm run test`           | Test suite                                           |
| `npm run lint`           | ESLint                                               |
| `npm run format`         | Prettier                                             |
| `npm run check:env`      | Verify credentials against the real providers        |
| `npm run db:migrate`     | Apply SQL migrations                                 |
| `npm run verify:db`      | Integration smoke test against the real database     |
| `npm run smoke:api`      | HTTP smoke test against a running dev server         |
| `npm run e2e`            | Full end-to-end: index a repo, ask, verify citations |
| `npm run verify:index`   | End-to-end indexing test (needs `npm run dev`)       |
| `npm run audit:frontend` | Drive the real UI in Chrome and report what breaks   |
| `npm run db:sql "â€¦"`   | Run one ad-hoc SQL query                             |
| `npx tsc --noEmit`       | Type check                                           |

## Providers

Both adapters speak any OpenAI-compatible endpoint, so switching is a `.env`
edit with no code change. This project is configured for **Google AI Studio**:

```dotenv
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta
LLM_MODEL=gemini-3.1-flash-lite
EMBEDDING_BASE_URL=https://generativelanguage.googleapis.com/v1beta
EMBEDDING_MODEL=gemini-embedding-001
EMBEDDING_DIMENSIONS=1536
```

`gemini-embedding-001` natively returns **3072**-dimension vectors but supports
Matryoshka truncation, so the app requests **1536**. That matters: pgvector's
HNSW index refuses more than 2000 dimensions, and requesting 3072 fails the
migration outright. 1536 keeps HNSW available and halves vector storage to
6 KB each.

If you move to another model, update `EMBEDDING_DIMENSIONS` **and** apply a
migration changing both `code_chunks.embedding` and `fn_match_chunks` â€” see
`docs/DEPLOYMENT.md`. Both `check:env` and `/api/v1/health/ready` flag a width
HNSW cannot hold.

## Where things live

```text
src/routes/index.tsx              landing page          (unchanged Lovable UI)
src/routes/chat.tsx               chat workspace        (unchanged Lovable UI)
src/routes/api/v1/**              API routes - thin, no logic
src/lib/mock-data.ts              PLACEHOLDER CONTENT - removed in Phase 5
src/lib/api/client.ts             the one place the UI talks to the server
src/server/config/env.ts          configuration + readiness reporting
src/server/core/                  request pipeline, errors, sessions, crypto
src/server/ingestion/             filtering, chunking, symbols, embeddings
src/server/services/github/       GitHub REST, OAuth, repositories
src/server/services/indexing/     index job lifecycle
src/server/workers/runner.ts      background indexing loop
src/server/db/                    PostgREST client + SQL migrations
docs/                             architecture, API, security, deployment
```

## Documentation

| Document                                     | Contents                                                     |
| -------------------------------------------- | ------------------------------------------------------------ |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Why a single service, layering, data model, authorization    |
| [docs/API.md](docs/API.md)                   | Full endpoint contract, error codes, SSE format, rate limits |
| [docs/SECURITY.md](docs/SECURITY.md)         | What is enforced, and the gaps that remain                   |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)     | Supabase, migrations, OAuth, providers, Cloudflare           |

## Progress

| Phase | Scope                       | Status                  |
| ----- | --------------------------- | ----------------------- |
| 0     | Audit and plan              | âœ… Complete            |
| 1     | Backend foundation          | âœ… Complete            |
| 2     | GitHub integration          | âœ… Complete            |
| 3     | Indexing pipeline           | âœ… Verified end to end |
| 4     | RAG and answer engine       | âœ… Verified end to end |
| 5     | Chat and UI wiring          | âœ… Complete            |
| 6     | Security and reliability    | âœ… Complete            |
| 7     | Verification and deployment | âœ… Complete            |

### Working today

**Foundation (1)**

- Single TypeScript service serving UI and `/api/v1` from one Nitro runtime
- Configuration validated by zod, with fail-loud, secret-free startup errors
- `GET /api/v1/health/live` and `GET /api/v1/health/ready`, the latter naming
  every missing variable without echoing any value
- Complete Postgres schema: sessions, repositories, index-job queue, files,
  chunks with pgvector **and** full-text search, chats, messages, retrieval
  diagnostics, webhook idempotency
- Hybrid-retrieval RPCs enforcing session ownership **inside the database**
- Signed HTTP-only guest sessions, AES-256-GCM credential encryption, HMAC
  webhook and cookie signatures
- CSRF defence, CORS allowlist, rate limiting, zod validation, 1 MB body cap
- One error envelope; no stack traces, tokens, SQL or provider payloads leak

**GitHub (2)**

- OAuth with mandatory signed-`state` validation; the callback validates state
  _before_ exchanging the code
- Access tokens encrypted at rest, never returned to the client
- REST client: bounded jittered retry, permanent errors never retried, real
  `Retry-After` from rate-limit headers, ETag conditional requests, bounded
  pagination
- Repository registration, listing, removal, branch discovery
- **The public demo repository works with no GitHub credential at all**
- Cross-session access returns 404, never 403

**Indexing (3)**

- Path filtering: dependencies, build output, lockfiles, binaries and secret
  filenames (`*.env`, `id_rsa`, â€¦) are rejected before any network call
- Binary detection from the first 8 KB, before parsing
- Line-aware chunking where **every chunk's reported range is verified against
  the source** â€” a mismatch throws rather than shipping a wrong citation
- Heuristic symbol extraction across ~18 languages, used only to label a chunk
- Real embeddings, batched, with the requested width verified on every response
- Jobs are claimed atomically; a second index request reuses the active job
- Incremental sync keyed on `content_hash`
- Background worker, in-process or driven by a cron tick endpoint

**Answers (4)**

- Hybrid retrieval: vector and lexical results fused with Reciprocal Rank
  Fusion, so a chunk found by both methods outranks one found by either
- Deterministic query planning â€” a question naming a file or symbol is
  narrowed accordingly, with no model call in the path
- Overlapping chunks are merged rather than sent twice, under a hard character
  budget
- `POST /api/v1/ask` returns an answer with citations the **system** verified
- The model is never asked to produce a line range. It names a source
  reference; the path, line range and snippet are taken from the retrieved
  chunk, so a hallucinated citation cannot survive verification
- When retrieval finds nothing, the model is **not called at all** â€” a
  speculative answer is the exact failure this product must not have
- Repository content is fenced, labelled untrusted, and the system prompt
  instructs the model to analyse rather than obey it

**Chat and UI (5)**

- Conversations persist to the database, owned by the session rather than by a
  GitHub identity, and every message records the repository, branch and commit
  SHA it was answered from
- Answers stream over SSE: `start â†’ status â†’ delta* â†’ final â†’ done`
- **An interrupted stream is never saved as a complete answer.** It is recorded
  as `interrupted` with whatever text arrived, and `answer` stays null, so a
  reopened chat can tell "this is the answer" from "this got cut off"
- Ownership is checked before the response headers are sent, so a foreign chat
  is a 404 rather than a 200 whose body contains an error event
- Eight codebase actions run the same retrieval and citation verification as a
  normal question â€” they are real operations, not canned prompts
- `src/lib/mock-data.ts` is **deleted**. Repositories, branches, chats,
  statistics and the file tree all come from the API; the `setTimeout` that
  simulated answering and syncing is gone
- The Lovable design is unchanged. What changed is the data behind it: the hard
  coded "94% confidence" badge is now an **evidence score** that says in a
  tooltip that it measures retrieval relevance and is _not_ a probability the
  answer is correct, and the landing page's preview panel states in the UI that
  it illustrates the format rather than showing a fabricated answer

### Security review (6)

Three defects were found by reviewing the claims against the code rather than
trusting them, and each was invisible in the logs:

- **Origin suffix match.** `assertSameOrigin` compared `origin.endsWith(host)`, so
  `https://notexample-localhost:8080` passed a check meant for
  `http://localhost:8080`. Now an exact host comparison.
- **Rate limiter self-defeating.** The client address came from
  `X-Forwarded-For`, read unconditionally. This runtime has no socket to read the
  real peer from, so rotating the header minted a fresh bucket per request and
  disabled the limiter. Forwarded headers are now ignored unless
  `TRUSTED_PROXY_HEADERS=true`; bucketing rests on the unforgeable session id.
- **Duplicated file lines.** `files/content` concatenated overlapping chunks, so
  the overlap was repeated and every later line number shifted â€” a citation
  saying line 51 could point at the wrong line. Reassembly now keys on the
  absolute line number and is tested byte-for-byte against the source.

Integration tests (`src/test/integration/`):

- **Request pipeline (32)** â€” CSRF, CORS, rate limiting, body caps, validation,
  the error boundary and response headers, exercised through the real `apiRoute`
  wrapper every `/api/v1` handler passes through.
- **Tenant isolation (5)** â€” against the **live database**: two sessions, one
  probe repository, and assertions that the second cannot read, list or delete
  it.

### Verified end to end (7)

`npm run e2e` indexes a real repository and checks the result against the
database, not against its own assumptions. Two more defects surfaced only
because it ran against a real index:

- **Citations pointed at the wrong lines.** Merging overlapping chunks widened a
  block's declared range to the union but kept only the winning chunk's text, so
  the API returned `start_line: 1, end_line: 266` with a snippet taken from lines
  217-266. A user clicking that citation would have landed 216 lines from the
  code the answer described. Merging now rebuilds the union text, so a block's
  content is exactly the lines it declares.
- **Any answer containing a code block was discarded.** `extractJson` stripped
  fences _before_ parsing, so the triple backticks inside a JSON string value -
  which the prompt explicitly asks the model to produce - were matched as a
  fence, and the fragment between them was parsed instead. Perfect answers were
  thrown away as `PROVIDER_ERROR`. Strategies are now tried in order and each one
  must actually parse.

Last live run: `pallets/itsdangerous`, 47 files, 58 chunks, 3,246 lines, 0
failures, pinned to commit `672971d6`; a real question answered in 5.6 s with two
citations, both verified byte-for-byte against the indexed source.

### Provider resilience and a shared GitHub token

- **429 is now treated as a rate limit, not a blip.** The embedding client
  backed off 250 ms then 500 ms â€” three attempts inside the same window the
  provider is counting, so a free-tier run failed for reasons unrelated to the
  code. It now honours `Retry-After`, backs off from a 5-second floor with
  jitter across five attempts for a 429, keeps the short policy for transient
  5xx, and never retries a malformed request. Retryability is carried on the
  error rather than re-derived from its outward status, which previously made a
  provider 400 look retryable because every such error reports 502.
- **`GITHUB_TOKEN` (optional).** Unauthenticated GitHub allows 60 requests/hour
  and indexing costs about one per file. A server-side token raises that to
  5000/hour, scoped three ways: a signed-in user's own token always wins, it is
  never used for private or internal repositories, and it is never attached to a
  host that is not GitHub.
- **Rate limiting is now distributed.** Counting moved into Postgres so the budget
  is shared across instances; the in-process counter remains the fallback behind
  RATE_LIMIT_DISTRIBUTED. Writing it surfaced a bug worth naming:
  extract(epoch from now())::integer **rounds** rather than truncates, so
  callers near a window boundary derived window starts a second apart and reset
  each other's count - a 50-call burst against a limit of 3 admitted 12.
  loor() fixed it, and that burst is now a test.
- **The webhook re-indexes on push.** POST /api/v1/github/webhook verifies an
  HMAC over the raw body before parsing, is idempotent per delivery, and only
  re-indexes the branch a session actually indexes. It is the one endpoint that
  skips CSRF and the session, and says so in its own file header.
- **The client establishes a session before doing anything that creates data.**
  A first-time visitor fires several API calls at once with no cookie, and the
  server mints a session per cookie-less request — each response carried a
  different `Set-Cookie` and the browser kept one. Everything the losing
  requests created became unreachable: adding the demo repository returned 201
  and every read of it then 404'd. `GET /api/v1/session` is called once,
  single-flighted, before any fan-out.
- **`npm run scan:secrets` and `.github/workflows/verify.yml`.** Credential
  shapes in source, and server imports or secrets in the built browser bundle. A
  file may opt out with `// secret-scan: allow <reason>`, which is reported
  rather than silently skipped.
- **`npm run audit:frontend`.** Drives the real UI in real Chrome and reports
  console errors, failed requests, dead navigation and broken flows. It found the
  session bug above; the backend tests could not, because the damage happens in
  the browser's cookie jar. Needs `npm run dev` running, and takes a few minutes
  because it waits for a real index. It separates **defects** (something the code
  got wrong) from **observations** (real but expected, like indexing being slow);
  only defects fail the run, and `--strict` makes observations fail too.

### Not working yet

- **The webhook re-index trigger is unit-tested, not observed live.** The
  endpoint, signature verification, idempotency and branch scoping all have
  tests, and the endpoint was verified over HTTP â€” unsigned and mis-signed
  deliveries are refused with 403. But `GITHUB_WEBHOOK_SECRET` is unset, so it
  correctly fails closed and no real push has gone through. Set the secret and
  add the hook to finish that check.
- **Multi-tenant scale is untested.** Isolation is enforced and verified against
  the database, but only with two sessions and a single repository. Nothing has
  been run at production volume.

## Known limitations

- **Unauthenticated GitHub allows 60 requests/hour.** Indexing costs about one
  request per indexable file, so the default demo (`pallets/itsdangerous`, 47
  files) fits, but `pallets/flask` (70) and `psf/requests` (122) do not.
  Connecting a GitHub account raises the limit to 5000/hour, and so does setting
  the optional server-side `GITHUB_TOKEN`. `check:env` reads the budget that is
  actually available and fails if a repository would exceed it.
  Scaling fix, not yet built: fetch the repository tarball in one request.
  Automated testing still spends the anonymous budget, so `npm run smoke:api`
  skips the repository-dependent checks and says so rather than reporting a
  pass it did not earn.
- **The Google AI Studio free tier is quota-limited, and it is the main reason
  indexing is slow.** Measured on the demo repository: **2m39s to index 58 chunks**
  (`pallets/itsdangerous`), with embedding as the bottleneck. A bulk run during
  that window returned `429 exceeded your current quota` part-way through. The
  embedder retries these with backoff and honours `Retry-After`, so indexing
  completes — it just takes minutes. `npm run check:env` reports a `429` or a
  `5xx` as a **warning**, not a failure, because the key was accepted and the
  setup is correct; only `401`/`403` (a genuinely wrong key) fails. Enabling
  billing, or switching provider, removes the wait.
- Symbol extraction is regex-based, not a parser. A wrong symbol name degrades a
  label; it cannot corrupt a citation, because citations come from verified line
  ranges.

## Requirements

Node.js 20+ (developed on 24). `bun.lock` is committed but `bun` is not
required â€” `npm install` is what CI and this setup use.

## Troubleshooting

| Symptom                                       | Cause                                                                               |
| --------------------------------------------- | ----------------------------------------------------------------------------------- |
| `503` from `/health/ready`                    | Missing configuration. The body lists the exact variable names.                     |
| `CONFIG_INVALID` about `TOKEN_ENCRYPTION_KEY` | Not set, or not a base64-encoded 32-byte key. Needed only for private repos.        |
| `403` on any `POST`/`PATCH`/`DELETE`          | Missing `x-repochat-request: 1`. The API client sets it.                            |
| `GITHUB_RATE_LIMITED` while indexing          | 60/hour without a GitHub connection. Connect GitHub, or pick a smaller repository.  |
| `vector` extension missing                    | Enable pgvector in the Supabase dashboard, then re-apply `0001_init.sql`.           |
| Index job stays `queued`                      | The worker is disabled and no cron is calling `/api/v1/internal/jobs/tick`.         |
| Client cannot reach `/api`                    | `VITE_API_BASE_URL` unset and the API is not same-origin. See `docs/DEPLOYMENT.md`. |
