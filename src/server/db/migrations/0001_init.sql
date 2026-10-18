-- RepoChat initial schema
-- Target: Supabase Postgres (pgvector). Idempotent: safe to run on a fresh or
-- already-provisioned project.
--
-- Access model
-- ------------
-- Every read and write goes through the server using the service-role key.
-- Direct client access is denied by enabling RLS on every table and creating
-- no policies: the `anon` and `authenticated` roles therefore have no access at
-- all, while `service_role` bypasses RLS. Repository-level authorization is
-- enforced twice - once in the API layer and again inside the RPC functions,
-- which require the caller's `session_id`.
--
-- NOTE ON VECTOR WIDTH
-- `code_chunks.embedding` is `vector(1536)`.
--
-- Two constraints decide this number:
--   * pgvector's HNSW index supports at most 2000 dimensions. Exceeding it
--     fails with `54000: column cannot have more than 2000 dimensions for
--     hnsw index`, which aborts the whole migration.
--   * `gemini-embedding-001` natively returns 3072, but is trained with
--     Matryoshka representation learning, so the OpenAI-compatible endpoint
--     accepts `dimensions: 1536` and returns an exactly-1536-wide vector. We
--     request the truncation; see `EMBEDDING_DIMENSIONS`.
--
-- 1536 is therefore the sweet spot: HNSW stays available (better recall and
-- lower latency than IVFFlat) and each vector costs 6 KB instead of 12 KB.
--
-- To change the width, alter BOTH `code_chunks.embedding` AND the
-- `vector(...)` argument of `fn_match_chunks` in the same migration, then
-- reindex every repository. Changing only the column breaks similarity search
-- at query time. If you go above 2000 dimensions you must also switch the
-- index to ivfflat.

create extension if not exists pgcrypto;
create extension if not exists vector;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$ begin
  create type repository_status as enum (
    'not_indexed', 'queued', 'indexing', 'ready', 'stale', 'failed'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type index_job_status as enum ('queued', 'running', 'succeeded', 'failed', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type message_role as enum ('user', 'assistant');
exception when duplicate_object then null; end $$;

do $$ begin
  create type message_status as enum ('pending', 'streaming', 'complete', 'interrupted', 'failed');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
create or replace function fn_touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sessions
-- ---------------------------------------------------------------------------
-- A session is created on first contact and carried in an HTTP-only signed
-- cookie. Guests are anonymous; the column exists so a future account linkage
-- does not require a migration.
create table if not exists app_sessions (
  id            uuid primary key default gen_random_uuid(),
  is_anonymous  boolean not null default true,
  github_login  text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);
create index if not exists app_sessions_last_seen_idx on app_sessions (last_seen_at desc);

-- ---------------------------------------------------------------------------
-- GitHub connections
-- ---------------------------------------------------------------------------
-- The access token is AES-256-GCM encrypted by the application before insert.
-- These columns are never selected by any API response.
create table if not exists github_connections (
  id                   uuid primary key default gen_random_uuid(),
  session_id           uuid not null references app_sessions (id) on delete cascade,
  github_user_id       bigint not null,
  github_login         text   not null,
  token_ciphertext     text,
  token_iv             text,
  scopes               text[] not null default '{}',
  expires_at           timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (session_id, github_user_id)
);
create index if not exists github_connections_session_idx on github_connections (session_id);

-- ---------------------------------------------------------------------------
-- Repositories
-- ---------------------------------------------------------------------------
create table if not exists repositories (
  id                  uuid primary key default gen_random_uuid(),
  session_id          uuid not null references app_sessions (id) on delete cascade,
  connection_id       uuid references github_connections (id) on delete set null,
  github_repo_id      bigint not null,
  owner               text   not null,
  name                text   not null,
  full_name           text   not null,
  description         text,
  visibility          text   not null check (visibility in ('public', 'private', 'internal')),
  default_branch      text   not null,
  selected_branch     text,
  indexed_commit_sha  text,
  status              repository_status not null default 'not_indexed',
  status_message      text,
  last_sync_at        timestamptz,
  last_error_code     text,
  files_indexed       integer not null default 0,
  chunks_indexed      integer not null default 0,
  lines_indexed       bigint  not null default 0,
  bytes_indexed       bigint  not null default 0,
  is_demo              boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (session_id, github_repo_id)
);
create index if not exists repositories_session_idx on repositories (session_id, updated_at desc);
create index if not exists repositories_status_idx  on repositories (status);

drop trigger if exists repositories_touch on repositories;
create trigger repositories_touch before update on repositories
  for each row execute function fn_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Index jobs
-- ---------------------------------------------------------------------------
-- The queue for ingestion. Rows are claimed atomically by fn_claim_index_jobs.
create table if not exists index_jobs (
  id                 uuid primary key default gen_random_uuid(),
  repository_id      uuid not null references repositories (id) on delete cascade,
  session_id         uuid not null references app_sessions (id) on delete cascade,
  branch             text   not null,
  target_commit_sha  text,
  full_rebuild       boolean not null default true,
  status             index_job_status not null default 'queued',
  step               text,
  progress_percent   integer not null default 0 check (progress_percent between 0 and 100),
  files_discovered   integer not null default 0,
  files_processed    integer not null default 0,
  files_skipped      integer not null default 0,
  files_failed       integer not null default 0,
  chunks_created     integer not null default 0,
  attempt            integer not null default 0,
  error_code         text,
  error_summary      text,
  locked_at          timestamptz,
  started_at         timestamptz,
  finished_at        timestamptz,
  queued_at          timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists index_jobs_claim_idx
  on index_jobs (status, queued_at)
  where status = 'queued';
create index if not exists index_jobs_repository_idx on index_jobs (repository_id, queued_at desc);

drop trigger if exists index_jobs_touch on index_jobs;
create trigger index_jobs_touch before update on index_jobs
  for each row execute function fn_touch_updated_at();

-- Only one live job per repository, so a double-click cannot start two
-- concurrent ingests of the same repository.
create unique index if not exists index_jobs_one_active_per_repo
  on index_jobs (repository_id)
  where status in ('queued', 'running');

-- ---------------------------------------------------------------------------
-- Indexed files
-- ---------------------------------------------------------------------------
-- One row per (repository, branch, path) holding the current active snapshot.
-- `content_hash` is what lets incremental sync skip re-embedding unchanged
-- files.
create table if not exists code_files (
  id            uuid primary key default gen_random_uuid(),
  repository_id uuid not null references repositories (id) on delete cascade,
  branch        text not null,
  commit_sha    text not null,
  path          text not null,
  language      text,
  size_bytes    integer not null default 0,
  line_count    integer not null default 0,
  content_hash  text not null,
  symbol_count  integer not null default 0,
  parser_version text,
  is_binary     boolean not null default false,
  indexed_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (repository_id, branch, path)
);
create index if not exists code_files_repo_branch_idx on code_files (repository_id, branch);
create index if not exists code_files_repo_path_idx   on code_files (repository_id, path);
create index if not exists code_files_repo_commit_idx on code_files (repository_id, commit_sha);
create index if not exists code_files_repo_lang_idx   on code_files (repository_id, language);

drop trigger if exists code_files_touch on code_files;
create trigger code_files_touch before update on code_files
  for each row execute function fn_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Chunks
-- ---------------------------------------------------------------------------
-- `text` holds the exact source lines [start_line, end_line] of the file at
-- `commit_sha`. Line ranges are one-based and inclusive.
create table if not exists code_chunks (
  id               uuid primary key default gen_random_uuid(),
  file_id          uuid not null references code_files (id) on delete cascade,
  repository_id    uuid not null references repositories (id) on delete cascade,
  session_id       uuid not null references app_sessions (id) on delete cascade,
  branch           text not null,
  commit_sha       text not null,
  path             text not null,
  language         text,
  chunk_index      integer not null,
  start_line       integer not null check (start_line >= 1),
  end_line         integer not null check (end_line >= start_line),
  symbol_name      text,
  symbol_kind      text,
  text             text not null,
  embedding        vector(1536),
  embedding_model  text,
  embedding_version text,
  chunker_version  text not null default 'line-v1',
  search_vector    tsvector generated always as (to_tsvector('simple', text)) stored,
  created_at       timestamptz not null default now(),
  unique (file_id, chunk_index)
);

-- Every retrieval filters on repository + branch + commit first, so these
-- composite indexes carry the selectivity.
create index if not exists code_chunks_scope_idx
  on code_chunks (repository_id, branch, commit_sha);
create index if not exists code_chunks_session_idx on code_chunks (session_id);
create index if not exists code_chunks_path_idx    on code_chunks (repository_id, path, start_line);
create index if not exists code_chunks_file_idx    on code_chunks (file_id, chunk_index);
create index if not exists code_chunks_symbol_idx
  on code_chunks (repository_id, symbol_name) where symbol_name is not null;
create index if not exists code_chunks_fts_idx on code_chunks using gin (search_vector);

create index if not exists code_chunks_embedding_hnsw_idx
  on code_chunks using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64);

-- ---------------------------------------------------------------------------
-- Chats and messages
-- ---------------------------------------------------------------------------
create table if not exists chats (
  id                 uuid primary key default gen_random_uuid(),
  session_id         uuid not null references app_sessions (id) on delete cascade,
  repository_id      uuid references repositories (id) on delete set null,
  branch             text,
  indexed_commit_sha text,
  title              text not null default 'New chat',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists chats_session_idx on chats (session_id, updated_at desc);

drop trigger if exists chats_touch on chats;
create trigger chats_touch before update on chats
  for each row execute function fn_touch_updated_at();

create table if not exists messages (
  id               uuid primary key default gen_random_uuid(),
  chat_id          uuid not null references chats (id) on delete cascade,
  session_id       uuid not null references app_sessions (id) on delete cascade,
  role             message_role not null,
  status           message_status not null default 'pending',
  content          text,
  citations        jsonb not null default '[]'::jsonb,
  related_files    jsonb not null default '[]'::jsonb,
  follow_ups       jsonb not null default '[]'::jsonb,
  insufficient_evidence boolean not null default false,
  retrieval_meta   jsonb not null default '{}'::jsonb,
  repository_id    uuid references repositories (id) on delete set null,
  branch           text,
  commit_sha       text,
  provider         text,
  model            text,
  latency_ms       integer,
  token_usage      jsonb,
  error_code       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists messages_chat_idx on messages (chat_id, created_at);
create index if not exists messages_session_idx on messages (session_id);

drop trigger if exists messages_touch on messages;
create trigger messages_touch before update on messages
  for each row execute function fn_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Retrieval diagnostics
-- ---------------------------------------------------------------------------
-- Debugging aid. Stores identifiers and counts only - never the retrieved
-- source text, so private code is not duplicated outside code_chunks.
create table if not exists retrieval_diagnostics (
  id                  uuid primary key default gen_random_uuid(),
  session_id          uuid not null references app_sessions (id) on delete cascade,
  repository_id       uuid,
  message_id          uuid references messages (id) on delete cascade,
  method              text not null,
  candidate_count     integer not null default 0,
  selected_count      integer not null default 0,
  selected_chunk_ids  uuid[] not null default '{}',
  model               text,
  latency_ms          integer,
  failure_reason      text,
  created_at          timestamptz not null default now()
);
create index if not exists retrieval_diagnostics_session_idx
  on retrieval_diagnostics (session_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Webhook idempotency
-- ---------------------------------------------------------------------------
create table if not exists webhook_events (
  id              bigserial primary key,
  delivery_id     text not null unique,
  event_type      text not null,
  repository_id   uuid references repositories (id) on delete cascade,
  processing      text not null default 'received',
  received_at     timestamptz not null default now(),
  processed_at    timestamptz
);
create index if not exists webhook_events_repository_idx on webhook_events (repository_id);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
-- No policies are created on purpose. `anon` and `authenticated` get nothing;
-- `service_role` bypasses RLS and is only ever used from the server.
do $$
declare t text;
begin
  foreach t in array array[
    'app_sessions', 'github_connections', 'repositories', 'index_jobs',
    'code_files', 'code_chunks', 'chats', 'messages',
    'retrieval_diagnostics', 'webhook_events'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

-- Hybrid-retrieval: vector similarity. The caller's session must own the
-- repository; the filter is applied inside the function so a bug in the API
-- layer cannot leak another session's chunks.
create or replace function fn_match_chunks(
  p_session_id    uuid,
  p_repository_id uuid,
  p_branch        text,
  p_commit_sha    text,
  p_embedding     vector(1536),
  p_top_k         integer default 20,
  p_path_prefix   text default null
)
returns table (
  id            uuid,
  file_id       uuid,
  path          text,
  language      text,
  start_line    integer,
  end_line      integer,
  symbol_name   text,
  symbol_kind   text,
  text          text,
  commit_sha    text,
  similarity    real
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id, c.file_id, c.path, c.language, c.start_line, c.end_line,
    c.symbol_name, c.symbol_kind, c.text, c.commit_sha,
    (1 - (c.embedding <=> p_embedding))::real as similarity
  from code_chunks c
  join repositories r on r.id = c.repository_id
  where c.session_id = p_session_id
    and r.session_id = p_session_id
    and c.repository_id = p_repository_id
    and c.branch = p_branch
    and c.commit_sha = p_commit_sha
    and c.embedding is not null
    and (p_path_prefix is null or c.path like p_path_prefix || '%')
  order by c.embedding <=> p_embedding
  limit greatest(coalesce(p_top_k, 20), 1);
$$;

-- Hybrid-retrieval: lexical. 'simple' config is deliberate: code identifiers
-- must not be stemmed.
create or replace function fn_search_chunks_lexical(
  p_session_id    uuid,
  p_repository_id uuid,
  p_branch        text,
  p_commit_sha    text,
  p_query         text,
  p_top_k         integer default 20,
  p_path_prefix   text default null
)
returns table (
  id            uuid,
  file_id       uuid,
  path          text,
  language      text,
  start_line    integer,
  end_line      integer,
  symbol_name   text,
  symbol_kind   text,
  text          text,
  commit_sha    text,
  similarity    real
)
language sql
stable
security definer
set search_path = public
as $$
  -- `websearch_to_tsquery` rather than `to_tsquery`: it accepts user-typed
  -- syntax without raising, so a question like `foo & | bar` degrades to a
  -- sensible query instead of erroring out the whole request.
  --
  -- The query is a tsquery, not a tsvector, because PostgreSQL 15 removed the
  -- `ts_rank_cd(tsvector, tsvector)` overload. Only the `(tsvector, tsquery)`
  -- forms still exist.
  with query as (
    select websearch_to_tsquery('simple', p_query) as tsq
  )
  select
    c.id, c.file_id, c.path, c.language, c.start_line, c.end_line,
    c.symbol_name, c.symbol_kind, c.text, c.commit_sha,
    ts_rank_cd(c.search_vector, query.tsq)::real as similarity
  from code_chunks c
  join repositories r on r.id = c.repository_id
  cross join query
  where c.session_id = p_session_id
    and r.session_id = p_session_id
    and c.repository_id = p_repository_id
    and c.branch = p_branch
    and c.commit_sha = p_commit_sha
    and (p_path_prefix is null or c.path like p_path_prefix || '%')
    and query.tsq is not null
    and numnode(query.tsq) > 0
    and c.search_vector @@ query.tsq
  order by ts_rank_cd(c.search_vector, query.tsq) desc
  limit greatest(coalesce(p_top_k, 20), 1);
$$;

-- Atomic queue claim. `for update skip locked` lets several workers drain the
-- queue without processing the same job twice.
create or replace function fn_claim_index_jobs(p_limit integer default 1)
returns table (
  id                uuid,
  repository_id     uuid,
  session_id        uuid,
  branch            text,
  target_commit_sha text,
  full_rebuild      boolean,
  attempt           integer
)
language sql
volatile
security definer
set search_path = public
as $$
  with candidates as (
    select j.id
    from index_jobs j
    where j.status = 'queued'
      and (j.locked_at is null or j.locked_at < now() - interval '5 minutes')
    order by j.queued_at asc
    for update skip locked
    limit greatest(coalesce(p_limit, 1), 1)
  ),
  claimed as (
    update index_jobs j
    set status      = 'running',
        locked_at   = now(),
        started_at  = coalesce(j.started_at, now()),
        attempt     = j.attempt + 1,
        updated_at  = now()
    from candidates c
    where j.id = c.id
    returning j.id, j.repository_id, j.session_id, j.branch,
              j.target_commit_sha, j.full_rebuild, j.attempt
  )
  select * from claimed;
$$;

-- Releases a job whose worker died. Safe to call repeatedly.
create or replace function fn_fail_stale_jobs(p_stale_seconds integer default 600)
returns integer
language sql
volatile
security definer
set search_path = public
as $$
  with released as (
    update index_jobs
    set status        = 'queued',
        locked_at      = null,
        error_code     = 'JOB_WORKER_LOST',
        error_summary  = 'The worker stopped before the job finished; it has been requeued.',
        updated_at     = now()
    where status = 'running'
      and coalesce(locked_at, started_at, created_at) < now() - make_interval(secs => greatest(coalesce(p_stale_seconds, 600), 60))
    returning id
  )
  select count(*)::integer from released;
$$;

-- Retention: removes idle guest sessions and their cascaded data.
create or replace function fn_prune_idle_sessions(p_idle_days integer default 30)
returns integer
language sql
volatile
security definer
set search_path = public
as $$
  with removed as (
    delete from app_sessions
    where is_anonymous = true
      and github_login is null
      and last_seen_at < now() - make_interval(days => greatest(coalesce(p_idle_days, 30), 1))
    returning id
  )
  select count(*)::integer from removed;
$$;