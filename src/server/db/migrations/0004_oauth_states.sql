-- Single-use OAuth state ledger.
--
-- The browser holds a signed, short-lived state cookie so a callback can be
-- bound to the initiating browser. This table adds the server-side half of
-- that boundary: a state nonce may be consumed exactly once, even if an
-- intercepted callback URL is replayed before its cookie expires.

create table if not exists oauth_states (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references app_sessions (id) on delete cascade,
  state_hash  text not null unique,
  expires_at  timestamptz not null,
  consumed_at timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists oauth_states_live_lookup_idx
  on oauth_states (session_id, state_hash, expires_at)
  where consumed_at is null;

create index if not exists oauth_states_expiry_idx on oauth_states (expires_at);
