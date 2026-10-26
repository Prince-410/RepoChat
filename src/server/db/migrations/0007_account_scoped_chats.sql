-- ---------------------------------------------------------------------------
-- Per-account chats and atomic account switching / removal.
--
-- 0006 gave repositories an account (`connection_id`) and made
-- `fn_register_github_connection` keep every account. A chat needs the same
-- owner so the sidebar can hide conversations from other accounts and removing
-- an account removes exactly what it created.
-- ---------------------------------------------------------------------------

alter table chats
  add column if not exists connection_id uuid references github_connections (id) on delete set null;

create index if not exists chats_session_connection_idx
  on chats (session_id, connection_id, updated_at desc);

-- Existing chats inherit the account that owns their repository. A chat
-- without a repository inherits the session's active account (which existed
-- before this migration if the session had any account at all).
update chats c
   set connection_id = r.connection_id
  from repositories r
 where c.repository_id = r.id
   and c.connection_id is null
   and r.connection_id is not null;

update chats c
   set connection_id = s.active_connection_id
  from app_sessions s
 where c.session_id = s.id
   and c.connection_id is null
   and s.active_connection_id is not null;

-- ---------------------------------------------------------------------------
-- Switching the active account.
-- ---------------------------------------------------------------------------
-- The session's `github_login` / `github_user_id` mirror the active connection,
-- which is what every existing authorization boundary reads. Doing the mirror
-- and the switch in one statement keeps them from disagreeing.
create or replace function fn_activate_github_connection(
  p_session_id uuid,
  p_connection_id uuid
)
returns table (id uuid, github_login text, scopes text[])
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_connection github_connections%rowtype;
begin
  select c.* into v_connection
    from github_connections c
   where c.id = p_connection_id
     and c.session_id = p_session_id;

  if not found then
    raise exception 'connection not found';
  end if;

  -- A credential-less row cannot drive any GitHub operation, so activating it
  -- would show "connected" while every call fails. Refuse up front.
  if v_connection.token_ciphertext is null or v_connection.token_iv is null then
    raise exception 'connection has no credential';
  end if;

  update app_sessions s
     set active_connection_id = v_connection.id,
         github_login = v_connection.github_login,
         github_user_id = v_connection.github_user_id,
         is_anonymous = false,
         last_seen_at = now()
   where s.id = p_session_id;

  return query
    select v_connection.id, v_connection.github_login, v_connection.scopes;
end;
$$;

-- ---------------------------------------------------------------------------
-- Removing an account.
-- ---------------------------------------------------------------------------
-- The product decision is that an account owns its repositories and chats:
-- removing the account removes everything created under it. Repositories,
-- chats and messages cascade accordingly, and the credential row goes last.
--
-- Removing the active account falls back to the most recently used remaining
-- account, or resets the session to anonymous when none is left. Removing a
-- non-active account leaves the active account untouched.
create or replace function fn_remove_github_connection(
  p_session_id uuid,
  p_connection_id uuid
)
returns table (removed_repositories integer, removed_chats integer, next_connection_id uuid)
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_owner uuid;
  v_active uuid;
  v_next uuid;
  v_repos integer := 0;
  v_chats integer := 0;
begin
  select c.session_id into v_owner
    from github_connections c
   where c.id = p_connection_id;

  if v_owner is null or v_owner <> p_session_id then
    raise exception 'connection not found';
  end if;

  select s.active_connection_id into v_active
    from app_sessions s
   where s.id = p_session_id;

  delete from chats ch
   where ch.session_id = p_session_id
     and ch.connection_id = p_connection_id;
  get diagnostics v_chats = row_count;

  delete from repositories r
   where r.session_id = p_session_id
     and r.connection_id = p_connection_id;
  get diagnostics v_repos = row_count;

  delete from github_connections c
   where c.id = p_connection_id
     and c.session_id = p_session_id;

  if v_active is not null and v_active is distinct from p_connection_id then
    return query select v_repos, v_chats, v_active;
    return;
  end if;

  select c.id into v_next
    from github_connections c
   where c.session_id = p_session_id
     and c.token_ciphertext is not null
     and c.token_iv is not null
   order by c.updated_at desc
   limit 1;

  if v_next is null then
    update app_sessions s
       set active_connection_id = null,
           is_anonymous = true,
           github_login = null,
           github_user_id = null,
           last_seen_at = now()
     where s.id = p_session_id;
  else
    update app_sessions s
       set active_connection_id = v_next,
           github_login = (select c.github_login from github_connections c where c.id = v_next),
           github_user_id = (select c.github_user_id from github_connections c where c.id = v_next),
           is_anonymous = false,
           last_seen_at = now()
     where s.id = p_session_id;
  end if;

  return query select v_repos, v_chats, v_next;
end;
$$;
