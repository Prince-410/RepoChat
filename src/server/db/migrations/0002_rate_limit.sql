-- 0002_rate_limit.sql
--
-- A distributed fixed-window rate limiter.
--
-- Why this exists: the in-process counter in `src/server/core/rate-limit.ts` is
-- correct for one Node process but each isolate gets its own budget, so N
-- instances mean N times the intended limit. This table makes the budget
-- global.
--
-- The increment happens inside one statement, so concurrent requests cannot
-- interleave between reading and writing the count - which is the bug that
-- makes naive read-then-write limiters admit far more than their limit.

create table if not exists rate_limit_counters (
  key          text primary key,
  -- The window this counter belongs to. Re-keying on the window start means the
  -- reset needs no scheduled job: the next request simply opens a new row.
  window_start timestamptz not null,
  count        integer     not null default 0
);

-- Expiry needs no cron either: stale windows are pruned on write.
create index if not exists rate_limit_counters_window_idx on rate_limit_counters (window_start);

create or replace function fn_rate_limit(
  p_key             text,
  p_limit           integer,
  p_window_seconds  integer default 60
)
returns table(allowed boolean, remaining integer, retry_after_seconds integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now      timestamptz := now();
  v_span     integer     := greatest(coalesce(p_window_seconds, 60), 1);
  v_limit    integer     := greatest(coalesce(p_limit, 1), 1);
  -- The start of the window this request belongs to. Every caller inside the
  -- same window derives the same value, which is what makes them contend for
  -- one row rather than each opening their own.
  -- `floor()` is load-bearing. `extract(epoch from ...)::integer` *rounds* to
  -- nearest rather than truncating, so two callers arriving near a boundary
  -- derived window starts one second apart. They then wrote to two different
  -- "same" windows, the `where window_start = v_window` update missed, and the
  -- next insert reset the count - the exact intermittent over-admission this
  -- function exists to prevent. Observed directly: window_start oscillating
  -- between 10:00:00 and 09:59:59 on consecutive calls.
  v_window   timestamptz := date_trunc('second', v_now)
                             - (floor(extract(epoch from v_now))::bigint % v_span)
                               * interval '1 second';
  v_count    integer;
  v_retry    integer;
begin
  -- Two steps, deliberately.
  --
  -- Step 1 establishes the row for this window and does **not** count: a fresh
  -- key is created with count 0, and a row left over from an earlier window is
  -- reset to 0. Neither branch increments, so losing this race costs nothing.
  --
  -- Step 2 is a plain UPDATE, which takes a row lock and reads the locked row,
  -- so `count + 1` is a genuine atomic read-modify-write. It always matches
  -- exactly one row, because step 1 guaranteed the row exists for this window.
  --
  -- Counting inside the upsert instead was measured over-admitting badly: 30
  -- concurrent calls against a limit of 10 admitted 15-19 and left the stored
  -- count at 21-25 rather than 30, with no request erroring - the increments
  -- were simply lost. A limiter that quietly admits double its budget is worse
  -- than one that admits slightly too few, so the extra statement is worth it.
  insert into rate_limit_counters (key, window_start, count)
  values (p_key, v_window, 0)
  on conflict (key) do update
     set count = case
                   when rate_limit_counters.window_start < v_window then 0
                   else rate_limit_counters.count
                 end,
         window_start = v_window;

  update rate_limit_counters
     set count = count + 1
   where key = p_key
     and window_start = v_window
  returning count into v_count;

  v_retry := greatest(
    1,
    ceil(extract(epoch from (v_window + make_interval(secs => v_span)) - v_now))
  );

  -- Opportunistic prune. Cheap because of the index, and bounded: it only
  -- touches windows more than a day old.
  delete from rate_limit_counters where window_start < v_now - interval '1 day';

  return query
    select
      v_count <= v_limit,
      greatest(v_limit - v_count, 0),
      v_retry;
end;
$$;

revoke execute on function fn_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function fn_rate_limit(text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
-- No policies on purpose. Only the service-role key, used exclusively from
-- server code, may call this.
do $$
declare t text;
begin
  foreach t in array array['rate_limit_counters'] loop
    if exists (
      select 1 from pg_tables
      where schemaname = 'public' and tablename = t and rowsecurity = false
    ) then
      execute format('alter table public.%I enable row level security', t);
      execute format('alter table public.%I force row level security', t);
    end if;
  end loop;
end $$;