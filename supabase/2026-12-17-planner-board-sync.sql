-- Planner board sync is isolated from desk_snapshots and its trade history.
create table if not exists public.desk_planner_boards (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null check (revision > 0),
  board jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.desk_planner_boards enable row level security;
revoke all on public.desk_planner_boards from public, anon, authenticated;
grant select on public.desk_planner_boards to authenticated;
create policy "Read own planner board" on public.desk_planner_boards
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.save_desk_planner_board(
  p_owner uuid, p_expected_revision bigint, p_board jsonb
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  next_revision bigint;
begin
  if caller is null or caller is distinct from p_owner then
    raise exception 'Planner board owner mismatch' using errcode = '42501';
  end if;
  if not exists (select 1 from public.desk_snapshots where user_id = caller) then
    raise exception 'Desk account is not initialized' using errcode = '42501';
  end if;
  if p_expected_revision is null or p_expected_revision < 0
     or jsonb_typeof(p_board) is distinct from 'object'
     or jsonb_typeof(p_board -> 'accounts') is distinct from 'object'
     or jsonb_typeof(p_board -> 'savedIdeas') is distinct from 'object'
     or octet_length(p_board::text) > 1000000 then
    raise exception 'Invalid planner board' using errcode = '22023';
  end if;
  if p_expected_revision = 0 then
    insert into public.desk_planner_boards(user_id, revision, board)
      values (caller, 1, p_board)
      on conflict (user_id) do nothing
      returning revision into next_revision;
  else
    update public.desk_planner_boards
      set revision = revision + 1, board = p_board, updated_at = now()
      where user_id = caller and revision = p_expected_revision
      returning revision into next_revision;
  end if;
  if next_revision is null then
    raise exception 'Planner board changed on another device' using errcode = '40001';
  end if;
  return next_revision;
end;
$$;

revoke all on function public.save_desk_planner_board(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.save_desk_planner_board(uuid,bigint,jsonb) to authenticated;
