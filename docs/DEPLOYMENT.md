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

Required for the public demo to work end to end:

| Variable                                                     | Purpose                  |
| ------------------------------------------------------------ | ------------------------ |
| `SUPABASE_URL`                                               | Database                 |
| `SUPABASE_SERVICE_ROLE_KEY`                                  | Database (server-only)   |
| `SESSION_SECRET`                                             | Signs the session cookie |
| `EMBEDDING_BASE_URL`, `EMBEDDING_API_KEY`, `EMBEDDING_MODEL` | Indexing                 |
| `LLM_API_KEY`, `LLM_MODEL`                                   | Answer generation        |

Optional: `TOKEN_ENCRYPTION_KEY` (only for private repos), `GITHUB_CLIENT_ID` /
`GITHUB_CLIENT_SECRET` (private repos), `GITHUB_WEBHOOK_SECRET` (push webhooks).

Check the result without starting anything else:

```sh
curl -s localhost:8080/api/v1/health/ready | jq
```

A `503` lists every missing variable by name.

## 4. GitHub OAuth (only for private repositories)

1. <https://github.com/settings/developers> → **OAuth Apps** → **New OAuth App**
2. Authorization callback URL — must match exactly, no trailing slash:
   - local: `http://localhost:8080/api/v1/github/callback`
   - production: `https://<your-domain>/api/v1/github/callback`
3. Copy the client id and secret into `.env`.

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

## 6. Run

```sh
npm install
npm run dev        # http://localhost:8080
npm run build && npm run preview
npm test
```

## 7. Production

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
