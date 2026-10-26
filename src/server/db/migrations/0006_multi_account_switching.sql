-- Multiple GitHub accounts per workspace, one active at a time.
--
-- `github_connections` has always allowed several rows per session
-- (`unique (session_id, github_user_id)`), but `fn_register_github_connection`
-- deleted every other row on connect. This migration changes connect into an
-- upsert, records which account is active, and binds each repository to the
-- account that registered it so background work always uses the right token.

alter table app_sessions
  add column if not exists active_connection_id uuid
    references github_connections (id) on delete set null;

create index if not exists app_sessions_active_connection_idx
  on app_sessions (active_connection_id);

-- Existing sessions have at most one connection, so the newest one becomes
-- active. Repositories inherit it; without this they would be invisible in the
-- active-account view and unusable by the worker.
update app_sessions s
   set active_connection_id = c.id
  from (
    select distinct on (session_id) session_id, id
      from github_connections
     order by session_id, updated_at desc
  ) c
 where s.id = c.session_id
   and s.active_connection_id is null;

update repositories r
   set connection_id = s.active_connection_id
  from app_sessions s
 where r.session_id = s.id
   and r.connection_id is null
   and s.active_connection_id is not null;

-- Upsert the account instead of replacing the session's whole credential set,
-- then make it active. The account picker is what lets a user choose a
-- different identity; connecting the same account merely refreshes its token.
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
declare
  v_connection_id uuid;
begin
  if not exists (select 1 from app_sessions s where s.id = p_session_id) then
    raise exception 'session not found';
  end if;

  insert into github_connections as c (
    session_id, github_user_id, github_login, token_ciphertext, token_iv, scopes
  ) values (
    p_session_id, p_user_id, p_login, p_token_ciphertext, p_token_iv, p_scopes
  )
  on conflict (session_id, github_user_id) do update
     set github_login     = excluded.github_login,
         token_ciphertext = excluded.token_ciphertext,
         token_iv         = excluded.token_iv,
         scopes           = excluded.scopes,
         updated_at       = now()
  returning c.id into v_connection_id;

  update app_sessions s
     set is_anonymous         = false,
         github_login         = p_login,
         github_user_id       = p_user_id,
         active_connection_id = v_connection_id,
         last_seen_at         = now()
   where s.id = p_session_id;

  return query
    select c.id, c.github_login, c.scopes
      from github_connections c
     where c.id = v_connection_id;
end;
$$;
