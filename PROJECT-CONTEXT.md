# RepoChat — Complete Project Context

> Current implementation reference for contributors, reviewers, deployment operators, and AI coding agents.
>
> Last reviewed: 2026-10-26. This document describes the current root application, including the multi-account and account-scoped chat migrations. It intentionally lists configuration variable names but never secret values.

## 1. Project Summary

RepoChat is a full-stack application for asking natural-language questions about GitHub repositories. It indexes source code, retrieves the most relevant code fragments, asks an LLM to answer only from that evidence, and returns citations tied to exact files, line ranges, branches, and commit SHAs.

The core product promise is not merely “chat with code.” It is **repository-grounded answers with auditable evidence**. RepoChat is designed to avoid plausible but unsupported answers: when retrieval finds no relevant source, the model is not called and the response reports insufficient evidence.

The application is implemented as one TypeScript service that hosts both:

- The React user interface.
- The versioned HTTP API under `/api/v1`.
- GitHub OAuth and repository integration.
- Repository indexing and background job coordination.
- Retrieval, answer generation, citation verification, and chat persistence.

## 2. Problem and Product Goals

Large repositories are difficult to understand through manual browsing alone. Developers commonly need to locate an implementation, trace data flow, identify an API endpoint, understand a file or symbol, or onboard to unfamiliar code. Generic LLM chat can answer quickly but may invent files, line numbers, or implementation details.

RepoChat addresses this by:

1. Registering a GitHub repository the user can access.
2. Indexing a specific branch and commit into line-aware chunks.
3. Retrieving semantic and lexical evidence for each question.
4. Giving the LLM only the selected evidence and strict instructions.
5. Verifying every returned citation against retrieved chunks.
6. Persisting the repository, branch, and commit used for each answer.

### Primary users

- Developers onboarding to an unfamiliar repository.
- Maintainers investigating implementation details.
- Reviewers tracing dependencies and data flow.
- Teams searching private repositories through their own GitHub credentials.
- Learners who need source-backed explanations rather than generic summaries.

### Common use cases

- “Where is authentication implemented?”
- “Explain this file or symbol.”
- “How does a request move from the route to the database?”
- “Which files implement this feature?”
- “Find similar code.”
- “Show API endpoints or dependencies.”
- “Summarize this repository.”
- “Create an onboarding guide from the indexed code.”

## 3. Current Feature Set

### Repository access

- GitHub OAuth for repositories visible to the connected account.
- Public demonstration repository support when configured.
- Public, private, and internal repository metadata.
- Branch discovery and explicit branch selection.
- Access revalidation before sensitive GitHub operations.
- Repository removal with cascaded indexed data cleanup.

### Multiple GitHub accounts

A browser session can retain multiple GitHub connections, with exactly one active connection at a time.

- Connecting an account upserts its credential instead of deleting other accounts.
- Switching accounts atomically updates the session’s active connection and mirrored GitHub identity.
- Repositories and chats carry a `connection_id` and are visible only for their owning account.
- Inactive-account data is hidden rather than mixed into the active workspace.
- A direct link to a chat owned by another retained account can offer an account switch instead of presenting a misleading missing-resource state.
- Removing an account is intentionally destructive for data owned by that account: its repositories, indexed content, chats, and messages are removed through database cascades.
- Removing the active account selects the most recently used credential-bearing remaining account.
- Removing the final account returns the session to anonymous mode.

### Repository explorer

- Indexed file tree built from the database, not placeholder data.
- Stored source-content viewing at the indexed commit.
- Lexical repository search.
- Repository statistics based on indexed rows.
- Dragging an indexed file or directory from the explorer into the chat composer.
- Drag-to-ask converts the dropped item into a repository path scope, allowing retrieval to narrow to a file or subtree.

### Chat

- Persistent conversations and messages.
- Newest-message positioning when reopening saved conversations.
- Smooth answer and message-entry transitions.
- Bottom-pinned composer within the chat workspace.
- Streaming answer progress with cancellation support.
- Verified citations, related files, and follow-up questions.
- Explicit interrupted and failed message states.
- Chat renaming and deletion.
- Repository, branch, and commit provenance stored with messages.

### Codebase actions

The following structured actions run through the same retrieval, generation, and citation-verification pipeline as ordinary questions:

- Explain file.
- Explain symbol.
- Summarize repository.
- Find similar code.
- Show dependencies.
- Find API endpoints.
- Explain data flow.
- Generate an onboarding guide.

## 4. Technology Stack

### Application and UI

- React 19.
- TypeScript 5.8.
- TanStack Start.
- TanStack Router.
- TanStack Query.
- Vite 8.
- Nitro server runtime.
- Tailwind CSS 4.
- shadcn/ui and Radix UI primitives.
- Lucide icons.
- Zod for runtime validation.

### Persistence and search

- Supabase Postgres.
- PostgREST from server-side code.
- pgvector.
- PostgreSQL full-text search.
- HNSW cosine-similarity vector index.

### External services

- GitHub REST API and OAuth.
- Any OpenAI-compatible chat-completions provider.
- Any OpenAI-compatible embeddings provider.

### Quality tooling

- Vitest.
- Testing Library.
- Playwright Core for browser-driven audits and end-to-end checks.
- ESLint and Prettier.
- GitHub Actions.

## 5. High-Level Architecture

```text
Browser
  │
  │ signed session cookie + JSON/SSE requests
  ▼
TanStack Start / Nitro service
  ├── React routes and UI
  ├── /api/v1 route handlers
  ├── request pipeline and session security
  ├── GitHub services
  ├── indexing and retrieval services
  ├── LLM and embedding adapters
  └── background worker runner
          │
          ├── GitHub REST API
          ├── OpenAI-compatible providers
          └── Supabase Postgres + pgvector
```

The browser never accesses Supabase with the service-role key and never receives a GitHub access token. All privileged access stays in server-only modules.

### Why one service

The single-service design keeps session cookies, OAuth callbacks, API authorization, SSE streaming, and the UI under one origin. It also avoids a separate frontend/backend deployment contract while preserving internal boundaries through server-only modules and dynamic imports from route handlers.

### Cloud/runtime database access

The server uses PostgREST over HTTPS. This avoids depending on raw PostgreSQL TCP connectivity in runtimes such as Cloudflare Workers while still centralizing database access in server modules.

## 6. Repository Structure

```text
.github/workflows/verify.yml       Continuous verification workflow
docs/ARCHITECTURE.md               Architecture and trust boundaries
docs/API.md                        API and SSE contracts
docs/SECURITY.md                   Security controls and known gaps
docs/DEPLOYMENT.md                 Setup, deployment, and operations
scripts/                           Environment, migration, smoke, audit, and E2E tools
src/components/                    UI components
src/components/chat/               Composer, messages, citations, and streaming UI
src/components/layout/             Sidebar, top bar, account notices, application shell
src/components/repository/         Repository selector, explorer, tree, and status UI
src/components/settings/           Settings and GitHub account management UI
src/hooks/useAppState.tsx           Main browser-side application state coordination
src/lib/api/client.ts               Only supported UI-to-server API client
src/lib/api/types.ts                Shared client API types
src/lib/repo-drag.ts                File/directory drag payload and scoped-question helpers
src/routes/                         Browser and API routes
src/routes/api/v1/                  Thin HTTP endpoints
src/server/config/                  Environment parsing and readiness checks
src/server/core/                    Route pipeline, sessions, crypto, errors, HTTP utilities
src/server/db/                      PostgREST access and SQL migrations
src/server/ingestion/               Filtering, chunking, symbols, and embedding preparation
src/server/llm/                     OpenAI-compatible provider adapter
src/server/retrieval/               Query planning, hybrid search, fusion, and context assembly
src/server/services/answer/         Answer, action, and streaming orchestration
src/server/services/chat/           Chat/message persistence
src/server/services/github/         OAuth, credentials, GitHub API, repos, and webhooks
src/server/services/indexing/       Index job lifecycle
src/server/workers/                 Queue runner
src/test/                           Unit and integration tests
frontend/                           Retained nested Lovable-origin frontend workspace; the root app is the integrated full-stack implementation
```

Route files should remain thin. Business rules belong in server services, retrieval/ingestion modules, or database functions.

## 7. Browser Application

### Application shell

The main workspace is composed of:

- A sidebar for chats and repository/account navigation.
- A top bar for the active repository and workspace controls.
- A central message list.
- A bottom composer.
- Repository explorer and settings surfaces.
- Account-switch notices when a requested chat belongs to a retained inactive account.

### State management

`src/hooks/useAppState.tsx` coordinates the UI’s selected repository, chats, account state, indexing progress, streaming lifecycle, and API mutations. Server data is obtained through `src/lib/api/client.ts`; UI components should not construct ad hoc API requests or import server code.

### Drag-to-ask behavior

Repository tree entries expose a controlled drag payload. Dropping a file or directory into the composer:

1. Validates that the payload originated from the repository explorer.
2. Extracts the normalized repository path and item type.
3. Adds a visible path reference to the composer.
4. Produces a scoped question when submitted.
5. Sends the optional `path` to the stream endpoint.
6. Restricts retrieval to the matching file or subtree.

Browser or operating-system file drops are not treated as repository paths.

### Streaming UX

The UI reads the SSE response through `fetch` and a stream reader because the request is a state-changing `POST`; native `EventSource` supports only `GET`. Status and delta events provide progressive feedback, while only the verified `final` event becomes the completed answer shown and stored as authoritative.

## 8. Request Processing Pipeline

API handlers are built through the shared route definition layer. The normal request path is:

1. Assign or validate a request ID.
2. Apply CORS rules.
3. Validate same-origin requirements for browser mutations.
4. Require `x-repochat-request: 1` on mutating browser requests.
5. Read or create the signed session.
6. Apply the configured rate-limit profile.
7. Enforce the request-body size limit.
8. Parse JSON and validate it with Zod.
9. Check authentication and resource ownership.
10. Invoke the relevant service.
11. Convert failures to the standard safe error envelope.
12. Emit structured, secret-redacted logs.

### Standard error envelope

```json
{
  "error": {
    "code": "STABLE_MACHINE_CODE",
    "message": "Safe user-facing message",
    "request_id": "correlation-id"
  }
}
```

Stack traces, SQL, tokens, provider payloads, and secret values are not returned to the browser.

## 9. Session and GitHub Identity Model

### Session creation

`GET /api/v1/session` establishes the signed `repochat_session` cookie before the UI fans out into concurrent data requests. This single-flight initialization prevents several first-load requests from independently creating sessions and orphaning data under losing cookies.

Cookie properties include:

- HttpOnly.
- SameSite=Lax.
- Signed by the server.
- Secure behavior in production.
- No browser-managed bearer token.

### GitHub OAuth

The OAuth flow:

1. Creates random state and stores it in a signed, short-lived HttpOnly cookie and replay-protection storage.
2. Optionally creates a PKCE verifier when configured for a compatible GitHub App.
3. Redirects to GitHub.
4. Validates provider errors and OAuth state before exchanging the code.
5. Exchanges the code only on the server.
6. Calls GitHub to identify the account.
7. Encrypts the token with AES-256-GCM.
8. Upserts the GitHub connection and makes it active.
9. Clears OAuth state and returns only to a validated same-origin path.

GitHub tokens are never included in API responses.

## 10. Database Model

All application tables have Row Level Security enabled and forced. No policies are granted to browser roles. The server uses the service role, while API checks and session-scoped database functions enforce ownership.

### Main tables

| Table | Purpose |
|---|---|
| `app_sessions` | Browser session, anonymous/authenticated state, mirrored active GitHub identity, active connection |
| `github_connections` | Per-session GitHub accounts and encrypted credentials |
| `repositories` | Registered GitHub repositories, owning account, selected branch, indexed commit, status, and counts |
| `index_jobs` | Durable indexing queue and progress counters |
| `code_files` | Indexed file snapshot, content hash, language, size, and commit |
| `code_chunks` | Line-aware searchable text chunks, symbols, vectors, and full-text index |
| `chats` | Account-scoped conversations and repository/commit context |
| `messages` | User/assistant turns, status, citations, retrieval metadata, provider, model, and provenance |
| `retrieval_diagnostics` | Retrieval identifiers, counts, timing, and failure metadata without duplicate source text |
| `webhook_events` | GitHub delivery idempotency and processing status |
| rate-limit storage | Shared request-budget counters used when distributed limiting is enabled |
| OAuth state storage | Expiring, one-time state records used for replay protection |

### Important relationships

- Deleting a session cascades its connections, repositories, jobs, chunks, chats, and messages.
- Deleting a repository cascades its files, chunks, and jobs.
- Deleting a chat cascades its messages.
- Repositories and chats are bound to their owning GitHub connection.
- Source chunks carry session, repository, branch, commit, path, and exact one-based inclusive line ranges.

### Migration sequence

- `0001_init.sql`: base schema, pgvector, retrieval RPCs, queue functions, and RLS.
- `0002_rate_limit.sql`: distributed rate-limit persistence.
- `0003_github_mandatory_auth.sql`: tightened GitHub authentication rules.
- `0004_oauth_states.sql`: durable OAuth state and replay protection.
- `0005_fix_register_github_connection.sql`: corrected connection registration behavior.
- `0006_multi_account_switching.sql`: retained accounts, active connection, repository ownership.
- `0007_account_scoped_chats.sql`: chat ownership, atomic activation, and destructive account removal.

Migrations are intended to be applied in filename order.

## 11. Repository Registration and Access

A repository is registered only after GitHub confirms the caller can read it. Registration is idempotent for the same session and GitHub repository ID, refreshes upstream metadata, and preserves a user-selected branch.

Authorization rules include:

- Repository IDs are always resolved within the current session and active connection.
- A resource owned by another session or inactive account is not exposed through ordinary active-account listings.
- Cross-session resource requests return `404`, not `403`, to avoid confirming that an identifier exists.
- Private repository operations require a valid credential belonging to the repository’s owning connection.
- Public repositories can use unauthenticated GitHub reads where the flow explicitly permits it.

## 12. Indexing Pipeline

Indexing is asynchronous. A sync request enqueues or reuses an active job and returns immediately with HTTP `202`.

### Queue behavior

- A partial unique index permits only one queued/running job per repository.
- Workers atomically claim work with `FOR UPDATE SKIP LOCKED`.
- Multiple workers can drain the queue without processing one job twice.
- Stale worker locks can be requeued.
- Progress includes step, percentage, discovered/processed/skipped/failed files, and chunk count.
- Development can run an in-process polling worker.
- Request-driven production platforms can disable the loop and invoke the protected internal tick endpoint on a schedule.

### Ingestion stages

1. Resolve the selected branch and immutable target commit.
2. List repository files through GitHub.
3. Reject ignored, generated, dependency, lock, secret-like, oversized, or unsupported paths.
4. Inspect initial bytes to reject binary files.
5. Fetch allowed source content without executing it.
6. Detect language and extract heuristic symbol labels.
7. Split source into line-aware chunks under line and byte limits.
8. Verify each chunk’s line range against source text.
9. Hash file content.
10. Reuse unchanged file chunks during incremental sync.
11. Batch embedding requests.
12. Verify every returned embedding has the configured width.
13. Store files, chunks, vectors, metadata, and the indexed commit.
14. Remove obsolete rows and update repository counts/status.

### Full and incremental sync

- Incremental sync keeps vectors for files whose content hashes are unchanged.
- Full rebuild discards and regenerates indexed vectors.
- A full rebuild is required after changing the embedding model, embedding version, or vector dimensions.

### Resource boundaries

Configurable limits cap repository file count, individual file bytes, chunk lines, chunk bytes, and total repository bytes. GitHub request limits are also operationally significant because the current indexer may fetch files individually.

## 13. Retrieval Pipeline

RepoChat uses hybrid retrieval rather than relying on vector search alone.

### Query planning

Before retrieval, deterministic logic inspects the question and optional path scope. Explicit file paths, directory paths, and symbol-like targets narrow retrieval without spending an LLM call on query planning.

### Candidate retrieval

Two session-scoped database searches run against the exact repository, branch, and indexed commit:

- **Vector search:** cosine similarity over 1536-dimensional embeddings through pgvector HNSW.
- **Lexical search:** PostgreSQL full-text search using code-friendly tokenization and `websearch_to_tsquery`.

Both database functions independently verify that the supplied session owns the repository.

### Fusion and context assembly

1. Vector and lexical result ranks are combined with Reciprocal Rank Fusion.
2. Duplicate chunks are removed.
3. Path and symbol constraints are applied.
4. Adjacent or overlapping chunks are merged.
5. Source ordering and line provenance are preserved.
6. A hard character budget limits the final evidence context.

The evidence score exposed to the UI measures retrieval relevance. It is not a probability that the answer is correct.

## 14. Answer Generation and Citation Guarantees

The answer service builds a prompt containing:

- The user’s question.
- Repository/branch/commit context.
- Numbered source evidence blocks.
- A system instruction treating repository and prior-chat content as untrusted data.
- A structured output requirement.

The model identifies source references but does not control authoritative citation metadata. After generation, the server:

1. Parses and validates structured output.
2. Resolves each citation reference to evidence actually supplied to the model.
3. Copies path, line range, commit SHA, language, and snippet from the retrieved chunk.
4. Discards invented or unknown references.
5. Counts rejected citations for diagnostics.
6. Filters related files to paths present in evidence.

Consequences:

- A model cannot successfully invent a file or line range.
- Citations remain auditable after a branch advances because they are commit-pinned.
- If retrieval returns no evidence, the LLM is not called.
- Insufficient evidence is a normal answer state, not a server error.
- Repository code and text are analyzed but never executed.

## 15. Chat and SSE Lifecycle

### Message statuses

Assistant messages can be:

- `pending`.
- `streaming`.
- `complete`.
- `interrupted`.
- `failed`.

Only a completed final result is exposed as a finished answer. An interrupted or failed turn does not masquerade as complete content when the chat is reopened.

### Stream event sequence

```text
start → status → delta* → final → done
```

- `start`: request and message identifiers.
- `status`: current stage such as retrieval.
- `delta`: progressive raw provider output for feedback.
- `final`: verified answer and evidence metadata.
- `done`: successful stream termination.
- `error`: terminal failure; no `done` follows.
- comment frames: keep-alives.

Ownership and repository/branch compatibility checks occur before SSE headers are sent. Once streaming starts, failures are represented as events because the HTTP status is already fixed.

Client cancellation uses an `AbortSignal`. The server stops work and records the assistant turn as interrupted.

## 16. API Surface

Base path: `/api/v1`.

### Session and health

- `GET /session`
- `GET /health/live`
- `GET /health/ready`

### GitHub

- `GET /github/status`
- `GET /github/connect`
- `GET /github/callback`
- `GET /github/repositories`
- `POST /github/accounts` with `activate` or `remove`
- `POST /github/disconnect`
- `POST /github/webhook`
- `POST /auth/logout`

### Repositories and indexing

- `GET /repositories`
- `POST /repositories`
- `POST /repositories/demo`
- `GET /repositories/{id}`
- `DELETE /repositories/{id}`
- `GET /repositories/{id}/branches`
- `GET /repositories/{id}/stats`
- `POST /repositories/{id}/sync`
- `GET /repositories/{id}/jobs/{job_id}`
- `GET /repositories/{id}/files/tree`
- `GET /repositories/{id}/files/content`
- `GET /repositories/{id}/search`
- `POST /repositories/action`

Full rebuilds use `/sync` with `full_rebuild: true`; there is no separate public `/index` endpoint contract.

### Answers and chats

- `POST /ask` for stateless answers.
- `GET /chats`
- `POST /chats`
- `GET /chats/{id}`
- `PATCH /chats/{id}`
- `DELETE /chats/{id}`
- `POST /chats/{id}/messages/stream`

The chat detail response includes messages; there is no separate public message-list endpoint.

### Internal worker

- `POST /internal/jobs/tick`

This endpoint is scheduler-facing and protected by `INTERNAL_JOB_TICK_SECRET`.

## 17. Security Model

### Secret handling

- GitHub credentials are encrypted at rest with AES-256-GCM.
- Encryption keys, session secrets, provider keys, database service credentials, webhook secrets, and worker secrets remain server-side.
- Readiness reports missing variable names, never values.
- Structured logging redacts known secret-bearing fields.
- Secret scanning covers source and the built browser bundle.

### Browser and request security

- Signed HttpOnly SameSite=Lax session cookies.
- Exact origin/host comparison rather than suffix matching.
- Production origin allowlist.
- `x-repochat-request: 1` required for browser mutations.
- CORS preflight behavior used as an additional cross-site request barrier.
- One-megabyte JSON body limit.
- Zod validation at external boundaries.
- Normalized repository paths and traversal rejection.
- Rate-limit profiles, including a stricter ask budget.
- Forwarded client-IP headers trusted only when explicitly enabled behind a proxy that overwrites them.

### Authorization defense in depth

- API handlers scope resources to the current session and active connection.
- Sensitive database RPCs also require and check the session ID.
- RLS is enabled and forced on all application tables.
- Browser database roles receive no table or function privileges.
- Foreign resource identifiers generally return `404`.

### OAuth and webhook security

- Signed, expiring OAuth state.
- State validation before code exchange.
- Constant-time comparisons where appropriate.
- Replay protection.
- Same-origin `returnTo` validation.
- GitHub webhook HMAC verification over exact raw request bytes before JSON parsing.
- Delivery idempotency.

### Prompt-injection boundary

Repository code, comments, documentation, filenames, and previous chat content are untrusted model data. They are fenced and labelled as evidence, and the model is instructed to analyze rather than obey embedded instructions. The application does not execute repository code.

## 18. Configuration Reference

Copy `.env.example` to `.env` for local development. Real values must never be committed, printed in reports, or sent to the browser.

### Runtime and origin

- `APP_ENV`
- `LOG_LEVEL`
- `FRONTEND_ORIGIN`

### Supabase

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

### Session and encryption

- `SESSION_SECRET`
- `TOKEN_ENCRYPTION_KEY`

### GitHub

- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `GITHUB_USE_PKCE`
- `GITHUB_WEBHOOK_SECRET`
- `GITHUB_DEMO_REPO`

### LLM

- `LLM_BASE_URL`
- `LLM_API_KEY`
- `LLM_MODEL`

### Embeddings

- `EMBEDDING_BASE_URL`
- `EMBEDDING_API_KEY`
- `EMBEDDING_MODEL`
- `EMBEDDING_DIMENSIONS`
- `EMBEDDING_VERSION`

### Ingestion limits

- `MAX_REPOSITORY_FILES`
- `MAX_FILE_BYTES`
- `MAX_CHUNK_LINES`
- `MAX_CHUNK_BYTES`
- `MAX_REPOSITORY_BYTES`

### Request and worker controls

- `MAX_QUESTION_CHARS`
- `RATE_LIMIT_PER_MINUTE`
- `RATE_LIMIT_ASK_PER_MINUTE`
- `INDEX_WORKER_ENABLED`
- `INDEX_WORKER_INTERVAL_MS`
- `INDEX_WORKER_CONCURRENCY`
- `TRUSTED_PROXY_HEADERS`
- `RATE_LIMIT_DISTRIBUTED`
- `INTERNAL_JOB_TICK_SECRET`

### Embedding dimension invariant

The current schema uses `vector(1536)`. The configured dimensions, `code_chunks.embedding`, and the argument type of `fn_match_chunks` must agree. HNSW supports at most 2000 dimensions, so increasing beyond that requires an index strategy change as well as a full repository reindex.

## 19. Local Development

### Prerequisites

- Node.js 22 or a compatible modern Node release.
- npm.
- A Supabase Postgres project with pgvector available.
- GitHub OAuth credentials for authenticated repository access.
- OpenAI-compatible LLM and embedding credentials.

### Setup

```sh
npm install
cp .env.example .env
npm run db:migrate
npm run check:env
npm run dev
```

The development server defaults to the origin configured by the project, commonly `http://localhost:8080`.

`check:env` makes real dependency checks. It is more useful than presence-only validation because it can detect invalid base URLs, incompatible provider responses, inaccessible projects, and embedding-width mismatches.

## 20. Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start development server |
| `npm run build` | Build browser and server output |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | Run TypeScript without emitting files |
| `npm run lint` | Run ESLint |
| `npm run format` | Format the workspace with Prettier |
| `npm test` | Run Vitest once |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run verify` | Typecheck, lint, test, build, and secret scan |
| `npm run check:env` | Validate configuration and live dependencies |
| `npm run scan:secrets` | Scan source and built browser assets for secrets |
| `npm run audit:frontend` | Drive the real UI and report regressions |
| `npm run e2e` | Index, ask, and verify citations end to end |
| `npm run db:migrate` | Apply ordered SQL migrations |
| `npm run verify:db` | Verify the configured live database |
| `npm run db:sql` | Execute an intentional ad hoc SQL query |
| `npm run smoke:api` | Exercise HTTP API contracts against a running app |
| `npm run verify:index` | Verify indexing against a running app |

Database and provider verification commands can touch real configured services. They should be run deliberately, especially when `.env` points at live project data.

## 21. Testing Strategy

### Unit tests

Unit coverage includes:

- Chunking, path filtering, binary detection, and ingestion behavior.
- Provider response parsing and embedding dimensions.
- Query planning, retrieval fusion, merging, and evidence limits.
- Citation verification and streaming behavior.
- Chat persistence and interrupted/failed message rules.
- OAuth, connection, repository, webhook, and indexing services.
- Browser state, view models, API client session initialization, and drag-to-ask helpers.

### Integration tests

Integration coverage includes:

- Request pipeline behavior.
- Same-origin and CSRF enforcement.
- Body limits and validation.
- Distributed rate limiting.
- Multi-tenant database isolation.
- GitHub connection RPCs.
- Internal worker tick authorization.
- Sync route behavior.

Credential-dependent suites skip when the required environment is not configured rather than pretending to validate a live integration.

### Browser and end-to-end verification

- Frontend audit drives the real UI in a browser.
- API smoke tests exercise route contracts.
- Index verification observes a real indexing lifecycle.
- Full E2E registers/indexes a repository, asks a question, and validates citation provenance.

### Continuous integration

The GitHub Actions verification job runs on Ubuntu with Node 22 and performs:

1. `npm ci`.
2. Unit and integration tests.
3. Type checking.
4. Linting.
5. Production build.
6. Secret scan over source and built browser output.

A failed build uploads server output for diagnosis. CI intentionally keeps `npm ci` for lockfile reproducibility.

## 22. Deployment and Operations

### Supabase

1. Create the project.
2. Enable pgvector.
3. configure server-only URL and service-role credentials.
4. Apply every migration in order.
5. Verify the schema and RPC behavior.

The service-role key must never be exposed to client code.

### GitHub OAuth

Create an OAuth application with a callback matching:

```text
https://<application-origin>/api/v1/github/callback
```

Development uses the configured local origin. OAuth Apps do not support PKCE in the same way as GitHub Apps; `GITHUB_USE_PKCE` should reflect the actual integration type.

### Provider configuration

LLM and embedding endpoints must expose OpenAI-compatible APIs. The chat and embedding providers may be different. Changing embedding model, dimensions, or version requires a full reindex.

### Worker operation

- Long-lived Node deployments can run the built-in worker loop.
- Request-driven/serverless deployments should disable the loop and schedule authenticated calls to `/api/v1/internal/jobs/tick`.
- Worker concurrency should match provider quotas and available runtime resources.

### Health and observability

- Liveness never touches the database.
- Readiness tests required dependencies and reports disabled/degraded features without secrets.
- Every request receives a correlation ID.
- Safe structured logs support request tracing.
- Job rows expose durable progress and failure summaries.

### Backups and retention

Supabase backups should cover the database. Indexed code and chats are application data and can contain private repository content, so backup access and retention must follow the same security expectations as the primary database. Idle anonymous-session pruning is supported through a database function.

## 23. Known Constraints and Limitations

- Only one branch snapshot is indexed per registered repository at a time.
- Answers cover the indexed commit, not necessarily the repository’s newest upstream commit.
- The current GitHub ingestion path can require approximately one request per indexable file; a tarball-based fetch is a documented scaling improvement.
- Heuristic symbol extraction labels chunks but is not a full language-server or AST implementation for every language.
- Retrieval relevance is not a correctness probability.
- Citation verification proves provenance, not that the model’s prose interpretation is logically correct.
- Very large or generated files, binaries, dependency trees, lockfiles, and secret-like paths are intentionally excluded.
- Provider availability and quotas affect indexing and answer generation.
- The nested `frontend/` workspace still contains Lovable-origin project material; the root source tree is the integrated application and should be treated as canonical for backend-connected work.
- Some introductory README status text is older than its own progress table and current implementation. Current code, migrations, tests, and the later completed-phase table are the stronger source of truth.

## 24. Operational Invariants

The following rules are central to maintaining correctness:

1. Never expose `.env` values, provider credentials, GitHub tokens, session secrets, encryption keys, webhook secrets, or the Supabase service-role key.
2. Never import server-only modules into browser bundles.
3. Keep browser API access centralized in `src/lib/api/client.ts`.
4. Keep route handlers thin and business logic in services/modules.
5. Scope every repository, chat, message, and retrieval operation to the current session and active connection.
6. Preserve `404` behavior for foreign resources.
7. Do not bypass OAuth state validation or exchange a code before validating state.
8. Do not execute repository content.
9. Do not accept model-supplied citation paths or line numbers as authoritative.
10. Do not call the model when retrieval yields no evidence.
11. Keep embedding configuration and database vector width synchronized.
12. Mark interrupted streams as interrupted, never complete.
13. Keep queue claims atomic and only one live job per repository.
14. Use immutable commit SHAs for stored evidence and citation links.
15. Treat account removal as destructive for data owned by that connection.
16. Do not replace strict CI installation with a permissive install command to hide lockfile drift.
17. Treat configured Supabase operations as operations against real data unless explicitly using an isolated test project.

## 25. Current Verified State

During the latest verification cycle:

- 41 test files and 609 tests passed.
- Type checking passed.
- Production build passed.
- Secret scanning reported no detected secrets.
- Lint completed with no errors; remaining messages were pre-existing Fast Refresh warnings.
- The lockfile was verified with the Node 22/npm 10 CI installation behavior.
- Browser layout checks passed for direct chat links, sidebar chat opening, and fresh short chats.
- The development server was restored and returned HTTP 200.

These results describe the checked workspace at that time; future changes should rerun the relevant commands.

## 26. Recommended Contributor Workflow

1. Read this file and the relevant document under `docs/`.
2. Inspect the current implementation rather than relying on stale top-level status text.
3. Preserve unrelated working-tree changes.
4. Make the smallest change that satisfies the requirement.
5. Add or update tests for changed behavior.
6. Run targeted tests during development.
7. Run typecheck, lint, tests, build, and secret scan before delivery.
8. Use live database/provider checks only when intentionally authorized and configured.
9. Review generated browser output for accidental server secret inclusion.
10. Do not commit or push unless explicitly requested.

## 27. Related Documentation

- `README.md`: concise project entry point and commands.
- `docs/ARCHITECTURE.md`: deeper architectural reasoning and trust boundaries.
- `docs/API.md`: request/response contracts, errors, and SSE event shapes.
- `docs/SECURITY.md`: security controls and remaining risks.
- `docs/DEPLOYMENT.md`: Supabase, providers, OAuth, runtime, worker, and production setup.
- `.env.example`: safe configuration template containing variable names and placeholders only.
