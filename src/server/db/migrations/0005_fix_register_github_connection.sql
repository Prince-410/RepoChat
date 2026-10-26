-- Fix `fn_register_github_connection`.
--
-- The 0003 body declared `returns table (id, github_login, scopes)`. Inside
-- PL/pgSQL those names become variables, so `where id = p_session_id` was
-- ambiguous between the OUT variable and `app_sessions.id` and raised
-- `column reference "id" is ambiguous` on every call. Qualifying the table
-- columns removes the ambiguity.
--
-- `create or replace` keeps this safe for databases that already ran 0003.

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
  if not exists (select 1 from app_sessions s where s.id = p_session_id) then
    raise exception 'session not found';
  end if;

  delete from github_connections where session_id = p_session_id;

  insert into github_connections (
    session_id, github_user_id, github_login, token_ciphertext, token_iv, scopes
  ) values (
    p_session_id, p_user_id, p_login, p_token_ciphertext, p_token_iv, p_scopes
  );

  update app_sessions s
     set is_anonymous   = false,
         github_login   = p_login,
         github_user_id = p_user_id,
         last_seen_at   = now()
   where s.id = p_session_id;

  return query
    select c.id, c.github_login, c.scopes
      from github_connections c
     where c.session_id = p_session_id;
end;
$$;
