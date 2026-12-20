-- Retire the whole-board write route without acknowledging stale edits.
-- The existing bigint RPC signature is kept so cached clients get HTTP 410,
-- not a PostgreSQL exception or a successful save. -1 is intentionally truthy
-- when parsed as the legacy PostgREST client's error body; never return null/0.
-- The replacement read/patch RPCs and Realtime trigger are untouched.
create or replace function public.save_desk_planner_board(
  p_owner uuid, p_expected_revision bigint, p_board jsonb
)
returns bigint language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_catalog.set_config('response.status', '410', true);
  perform pg_catalog.set_config('response.headers', '[{"X-Swing-Desk-Min-Version":"3.68.0"}]', true);
  return -1;
end;
$$;
revoke all on function public.save_desk_planner_board(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.save_desk_planner_board(uuid,bigint,jsonb) to authenticated;

-- Preflight checks in the same migration transaction.
do $check$
declare result bigint;
begin
  if to_regprocedure('public.patch_desk_planner_board(uuid,bigint,jsonb)') is null
     or to_regprocedure('public.read_desk_planner_board(uuid)') is null
     or not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='desk_planner_events') then
    raise exception 'Current planner sync dependencies missing';
  end if;
  result := public.save_desk_planner_board(null, 0, '{}'::jsonb);
  if result is distinct from -1 or current_setting('response.status',true) is distinct from '410' then
    raise exception 'Retired planner RPC did not reject';
  end if;
  perform pg_catalog.set_config('response.status','200',true);
  perform pg_catalog.set_config('response.headers','[]',true);
end
$check$;
