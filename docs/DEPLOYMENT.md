# Deployment

## 1. Provision Supabase

1. Create a project at <https://supabase.com>.
2. **Enable pgvector** — _Database → Extensions_ → `vector`.
3. Copy the project URL and the **service-role** key
   (_Project Settings → API Keys_). The service-role key bypasses RLS and must
   never reach a browser.

## 2. Apply migrations

`src/server/db/migrations/0001_init.sql` is idempotent. Apply it once, in
filename order.

**Supabase SQL editor** (no tooling needed) — paste the file contents and run.

**Supabase CLI**

```sh
supabase link --project-ref <your-project-ref>
supabase db push
```

**psql** (direct connection string, port 5432)

```sh
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f src/server/db/migrations/0001_init.sql
```

Migrations are never applied implicitly at boot — a schema that changes only
when someone happens to restart the process cannot be reasoned about.

> Changing `EMBEDDING_DIMENSIONS` requires a new migration: the
> `code_chunks.embedding` column width is fixed by `0001`. Existing repositories
> must then be reindexed.

## 3. Configure the environment

```sh
cp .env.example .env
```

Generate the two secrets the app needs:

```sh
# SESSION_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"

# TOKEN_ENCRYPTION_KEY (must be exactly 32 bytes)
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Required for authenticated repository access:

| Variable                                                     | Purpose                  |
| ------------------------------------------------------------ | ------------------------ |
| `SUPABASE_URL`                                               | Database                 |
| `SUPABASE_SERVICE_ROLE_KEY`                                  | Database (server-only)   |
| `SESSION_SECRET`                                             | Signs the session cookie |
| `EMBEDDING_BASE_URL`, `EMBEDDING_API_KEY`, `EMBEDDING_MODEL` | Indexing                 |
| `LLM_API_KEY`, `LLM_MODEL`                                   | Answer generation        |

`TOKEN_ENCRYPTION_KEY`, `GITHUB_CLIENT_ID`, and `GITHUB_CLIENT_SECRET` are
required for every repository feature. `GITHUB_WEBHOOK_SECRET` is optional and
needed only for push webhooks.

Check the result without starting anything else:

```sh
curl -s localhost:8080/api/v1/health/ready | jq
```

A `503` lists every missing variable by name.

## 4. GitHub OAuth (required for repository access)

1. <https://github.com/settings/developers> → **OAuth Apps** → **New OAuth App**
2. Authorization callback URL — must match exactly, no trailing slash:
   - local: `http://localhost:8080/api/v1/github/callback`
   - production: `https://<your-domain>/api/v1/github/callback`
3. Copy the client ID and secret into `.env`, alongside `SESSION_SECRET` and
   `TOKEN_ENCRYPTION_KEY`.
4. Apply every additive migration, including `0004_oauth_states.sql`, before
   accepting sign-ins. It records only a hash of each short-lived OAuth nonce
   and prevents callback replay.

The app requests the narrowest scopes that support the product. A public
repository is indexed through the unauthenticated API, so a visitor who never
connects GitHub can still use the demo — which is what rule 6 of the brief
requires.

For production, prefer a **GitHub App** with per-repository installation so a
user grants access to one repo rather than to a whole account. The connector is
isolated behind `src/server/services/github/` for that migration.

## 5. Providers

Both adapters speak any OpenAI-compatible endpoint, so no code change is needed
to switch.

| Variable             | OpenAI                      | Groq                             | OpenRouter                     | Ollama (local)              |
| -------------------- | --------------------------- | -------------------------------- | ------------------------------ | --------------------------- |
| `LLM_BASE_URL`       | `https://api.openai.com/v1` | `https://api.groq.com/openai/v1` | `https://openrouter.ai/api/v1` | `http://127.0.0.1:11434/v1` |
| `EMBEDDING_BASE_URL` | `https://api.openai.com/v1` | —                                | `https://openrouter.ai/api/v1` | `http://127.0.0.1:11434/v1` |

`EMBEDDING_DIMENSIONS` must match the model, and must equal the `vector(N)`
width in `code_chunks`:

| Model                                | Dimensions                           |
| ------------------------------------ | ------------------------------------ |
| `gemini-embedding-001` (Google)      | 3072 native; **1536 requested** here |
| `text-embedding-3-large`             | 3072                                 |
| `text-embedding-3-small` / `ada-002` | 1536                                 |
| `nomic-embed-text`                   | 768                                  |

> Changing the width requires a migration that changes **both**
> `code_chunks.embedding` **and** the `vector(...)` argument of
> `fn_match_chunks`. Changing only the column makes similarity search fail at
> query time. Existing repositories must then be reindexed.

Two providers may share one key, and often should: `EMBEDDING_API_KEY` and
`LLM_API_KEY` are separate variables so an OpenAI key and, say, a Groq key can
coexist, but nothing requires them to differ.

### Provider rate limits

A free-tier embedding quota is a **per-minute** budget, and the client is built
for it: a `429` is honoured using `Retry-After` when present, and otherwise
retried five times from a five-second floor with jitter. A transient `5xx` keeps
the short retry policy, and a malformed request is never retried at all.

If a bulk index still fails on `429`, the budget is genuinely exhausted for the
minute — either wait, lower `EMBEDDING_BATCH_SIZE`, or use a paid key.

## 6. Run

```sh
npm install
npm run dev        # http://localhost:8080
npm run build && npm run preview
npm test
npm run check:env # every credential, verified against its provider
```

## 7. Production

### Vercel

Nitro auto-detects Vercel (`VERCEL=1` during `vercel build`), so no preset is
pinned in `vite.config.ts`. Working CLI flow:

```sh
vercel link --yes --project repo-chat
vercel env add <KEY> production    # every variable from `.env` (values over stdin)
vercel pull --yes --environment production
vercel build --prod                # verifies Nitro picked the vercel preset
vercel deploy --prebuilt --prod
```

Notes that differ from the Workers path:

- **Secrets** are normal `process.env` here — no Workers bindings. Set each
  variable through `vercel env add` or the dashboard; values must not be
  committed.
- **`INDEX_WORKER_ENABLED=false`** is set on the Vercel project, and the queue
  is drained by `.github/workflows/index-tick.yml`, a scheduled GitHub Actions
  job calling `POST /api/v1/internal/jobs/tick` with the
  `INTERNAL_JOB_TICK_SECRET` bearer token. It needs the repository secrets
  `VERCEL_PRODUCTION_URL` and `INTERNAL_JOB_TICK_SECRET` and the repo variable
  `ENABLE_INDEX_TICK=true`, then runs every five minutes (GitHub's shortest
  cron interval; `INDEX_WORKER_INTERVAL_MS` applies to the in-process runner).
- **`FRONTEND_ORIGIN`** must be the production Vercel domain, exactly
  (e.g. `https://repo-chat-prince21.vercel.app`), for CORS and the OAuth
  redirect allowlist.
- **Deployment protection**: leave "Standard Protection" scoped to *preview
  only* (Project Settings → Deployment Protection). Vercel gates new projects
  at "all except custom domains", which SSO-blocks the vercel.app production
  domain and every OAuth callback for real visitors.
- **Node**: project setting *Node.js Version* should be `24.x` (`26.x` is
  invalid).
- The registered OAuth callback URL then becomes
  `https://repo-chat-prince21.vercel.app/api/v1/github/callback`.

### Cloudflare Workers

`npm run build` emits `.output/` via Nitro. The default preset targets
**Cloudflare Workers**:

```sh
npx nitro deploy --prebuilt
```

Because that platform has no `process.env`, secrets are read from platform
bindings. `src/server.ts` passes the binding object to `setRuntimeEnv()` on every
request, so bind the same names as the variables above.

If you deploy to Node instead, set the preset and use a normal environment:

```sh
NITRO_PRESET=node-server node .output/server/index.mjs
```

### CORS and origins

Set `FRONTEND_ORIGIN` to the exact production origin(s), comma-separated:

```dotenv
FRONTEND_ORIGIN=https://app.example.com
```

### Background indexing

A single service on a request-driven platform cannot run a long ingest inside a
chat request, so the queue is drained by an explicit tick:

```dotenv
INDEX_WORKER_ENABLED=false
INTERNAL_JOB_TICK_SECRET=<generated>
```

```sh
curl -X POST https://<your-domain>/api/v1/internal/jobs/tick \
  -H "authorization: Bearer $INTERNAL_JOB_TICK_SECRET"
```

Invoke it from a scheduled trigger — Cloudflare Cron Triggers
(`crons` in `wrangler.jsonc`), or any external scheduler at roughly
`INDEX_WORKER_INTERVAL_MS`. With `INDEX_WORKER_ENABLED=true` (the default, used
in development) the runner starts in-process and no tick is needed.

### Backups

Supabase offers daily point-in-time recovery on paid plans. Enable it before
relying on stored chats. `code_chunks` and embeddings are **derived data** and
can be rebuilt from GitHub at any time; `chats`, `messages`, `repositories` and
`github_connections` are not.

### Retention

`fn_prune_idle_sessions()` deletes anonymous sessions (and everything cascaded
from them) after a configurable idle period. Call it on a schedule.

---

## Production verification

Run in this order after every deploy. Each step names what a wrong
configuration looks like, because "it returned 200" is not the same as "it
worked".

### 1. Configuration

```sh
node scripts/check-env.mjs
```

Exits non-zero on a problem and prints the **variable name** for anything
missing, never a value. It verifies the database is reachable and migrated, that
the embedding provider returns vectors at the configured width, that the LLM
completes, that the session and encryption keys are valid, and that the demo
repository is public and fits the GitHub request budget.

### 2. Health

```sh
curl -s https://<your-domain>/api/v1/health/live
curl -s https://<your-domain>/api/v1/health/ready | jq
```

`ready` must be `200`. A `503` names every missing variable in `issues[]` and is
also the signal to drain the instance from the load balancer.

### 3. CORS and origins

`FRONTEND_ORIGIN` must be the deployed origin, exactly — scheme, host, and port
if any. A trailing slash or a missing scheme silently matches nothing.

```sh
# Must include: access-control-allow-origin, access-control-allow-credentials, vary
curl -si https://<your-domain>/api/v1/repositories -H "origin: https://app.example.com" | grep -i access-control

# Must include NO access-control-allow-origin
curl -si https://<your-domain>/api/v1/repositories -H "origin: https://evil.example" | grep -i access-control
```

A missing allow-origin on the **preflight** is the failure that matters: the
browser then blocks the CSRF header, so every write silently fails while reads
keep working and nothing looks broken.

```sh
curl -si -X OPTIONS https://<your-domain>/api/v1/repositories \
  -H "origin: https://app.example.com" -H "access-control-request-method: POST"
```

### 4. OAuth callback URL

Must match, character for character:

```
https://<your-domain>/api/v1/github/callback
```

The `redirect_uri` is derived from the request origin, so a proxy that rewrites
`Host` or `X-Forwarded-Proto` produces a different value than the one you
registered. Check it directly:

```sh
curl -si https://<your-domain>/api/v1/github/connect | grep -i location
```

`Location` must be `https://github.com/login/oauth/authorize?...` with a
`redirect_uri` matching the registered value. If GitHub reports
`redirect_uri_mismatch`, this is the cause.

### 5. Worker availability

Indexing is queued, so a missing worker looks like a job that never starts.

```sh
curl -s https://<your-domain>/api/v1/health/ready | jq '.issues'   # must be []
```

- `INDEX_WORKER_ENABLED=true` (Node, long-lived) — the runner starts in-process.
  Confirm with the log line `index_worker.started`.
- `INDEX_WORKER_ENABLED=false` (Workers, serverless) — something must be calling
  the tick. Confirm by checking your scheduler's last successful run; a tick
  returning `401` means `INTERNAL_JOB_TICK_SECRET` does not match.

### 6. End to end

```sh
# locally
npm run dev && node scripts/e2e.mjs

# against a deployed origin
E2E_BASE_URL=https://<your-domain> node scripts/e2e.mjs
```

Registers the demo repository, indexes it for real, asks a question, and verifies
**every citation against the indexed source**. This is the only check that
proves the product works rather than that the endpoints respond. It deletes the
repository when it finishes.

### 7. Backups

Before relying on stored chats, confirm point-in-time recovery is enabled on the
Supabase project and that a restore has been attempted once. `code_chunks` and
embeddings are derived and rebuildable from GitHub; `chats`, `messages`,
`repositories` and `github_connections` are not.

---

## Operations

| Endpoint                           | Use                                            |
| ---------------------------------- | ---------------------------------------------- |
| `GET /api/v1/health/live`          | Liveness probe — no dependencies touched       |
| `GET /api/v1/health/ready`         | Readiness; returns which variables are missing |
| `GET /api/v1/health/ready` → `503` | Drain this instance                            |

Logs are one JSON object per line carrying `requestId`, `routeKey`, `status`,
`latencyMs`, `sessionId` and a safe `code`. Tokens, keys and passwords are
redacted before serialization. Retention is the platform log driver's concern.

---

## Escalation path

The brief's reference architecture (`backend/` with FastAPI, Postgres, pgvector
and Redis) is not built. The choice was deliberate and is recorded in
`docs/ARCHITECTURE.md`. Reach for it when one of these becomes true:

- indexing outgrows a single service and needs an independent worker fleet
- repository size requires a queue with backpressure and retry policies beyond
  Postgres `skip locked`
- a language- or parser-heavy pipeline is needed that TypeScript cannot support

The contract in `docs/API.md` does not change if that happens — the UI talks to
the API through `src/lib/api/client.ts`, which is the only thing that would need
a new base URL.
