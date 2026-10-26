-- GitHub-mandatory authentication (additive, backward compatible).
--
-- Context
-- -------
-- RepoChat now requires GitHub OAuth sign-in before any repository feature can
-- be used; anonymous access to repositories, chats and indexed content is gone.
-- The session remains the browser's tenant (every table is keyed by
-- session_id), but a session is only usable once the OAuth callback has
-- upgraded it.
--
-- What changes here
-- -----------------
-- 1. `app_sessions.github_user_id` records the *stable* provider identity, not
--    just the mutable login. Linking is part of the same round trip that stores
--    the credential, via `fn_register_github_connection`.
-- 2. `app_sessions.revoked_at` makes server-side logout possible. No row is
--    deleted: every other table holds a foreign key to `app_sessions`, so
--    deleting a session would cascade-destroy the user's repositories and
--    chats. A revoked session simply stops resolving.
-- 3. `fn_register_github_connection` replaces the two-step upsert+link. It is
--    one SQL statement, so a concurrent OAuth callback cannot interleave: each
--    call replaces the session's existing connection wholesale (which also
--    supports connecting a *different* GitHub account on the same session) and
--    upgrades the session atomically.
--
-- No existing rows are deleted, reassigned or rewritten. Legacy anonymous
-- sessions simply remain permanently unusable for repository features - their
-- data stays in place, and the retention function already prunes idle
-- anonymous sessions (`fn_prune_idle_sessions`).

-- ---------------------------------------------------------------------------
-- 1. Session columns
-- ---------------------------------------------------------------------------
alter table app_sessions add column if not exists github_user_id bigint;
alter table app_sessions add column if not exists revoked_at timestamptz;

-- Lookups by provider identity (e.g. future cross-session reconciliation).
create index if not exists app_sessions_github_user_idx
  on app_sessions (github_user_id)
  where github_user_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Atomic connection registration
-- ---------------------------------------------------------------------------
-- Replaces a session's stored credential with a new one and links the session
-- to the provider identity in the same statement.
--
-- `fn_match_chunks`-style safety is not needed here: the caller is the server
-- with the service-role key, and the function is called only from the OAuth
-- callback after the token has been verified against GET /user.
create or replace function fn_register_github_connection(
  p_session_id      uuid,
  p_user_id         bigint,
  p_login           text,
  p_token_ciphertext text,
  p_token_iv        text,
  p_scopes          text[]
)
returns table (
  id           uuid,
  github_login text,
  scopes       text[]
)
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from app_sessions where id = p_session_id) then
    raise exception 'session not found';
  end if;

  -- Replacing (not appending) means a session always has at most one
  -- connection, however many times it connects or switches accounts, and a
  -- concurrent double-callback converges on exactly one row.
  delete from github_connections where session_id = p_session_id;

  insert into github_connections (
    session_id, github_user_id, github_login, token_ciphertext, token_iv, scopes
  ) values (
    p_session_id, p_user_id, p_login, p_token_ciphertext, p_token_iv, p_scopes
  );

  update app_sessions
     set is_anonymous   = false,
         github_login   = p_login,
         github_user_id = p_user_id,
         last_seen_at   = now()
   where id = p_session_id;

  return query
    select c.id, c.github_login, c.scopes
      from github_connections c
     where c.session_id = p_session_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Server-side logout
-- ---------------------------------------------------------------------------
create or replace function fn_revoke_session(p_session_id uuid)
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update app_sessions
     set revoked_at = now()
   where id = p_session_id
     and revoked_at is null;
$$;
