-- Existing board/ledger untouched. One owner-scoped change notification row
-- (no accumulating event log). A skipped revision causes snapshot recovery.
create table if not exists public.desk_planner_events (
 user_id uuid primary key references auth.users(id) on delete cascade,
 revision bigint not null check (revision > 0),
 changes jsonb not null check (jsonb_typeof(changes) = 'array')
);
alter table public.desk_planner_events enable row level security;
revoke all on public.desk_planner_events from public, anon, authenticated;
grant select on public.desk_planner_events to authenticated;
create policy "Read own planner events" on public.desk_planner_events for select
 to authenticated using (user_id = (select auth.uid()));

-- Derive changed idea after-images, including legacy writes, atomically from
-- authoritative board rows. No full-board Realtime payload or client writes.
create or replace function public.emit_desk_planner_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 previous jsonb := case when TG_OP='INSERT' then '{"accounts":{},"savedIdeas":{}}'::jsonb else OLD.board end;
 delta jsonb;
begin
 with before_ideas as (
  select p.key as portfolio, i.value->>'id' as id, g.name as grp, i.value as idea
  from (values ('accounts'),('savedIdeas')) g(name)
  cross join lateral jsonb_each(previous->g.name) p
  cross join lateral jsonb_array_elements(p.value) i
 ), after_ideas as (
  select p.key as portfolio, i.value->>'id' as id, g.name as grp, i.value as idea
  from (values ('accounts'),('savedIdeas')) g(name)
  cross join lateral jsonb_each(NEW.board->g.name) p
  cross join lateral jsonb_array_elements(p.value) i
 )
 select coalesce(jsonb_agg(jsonb_build_object('portfolio',coalesce(a.portfolio,b.portfolio),'id',coalesce(a.id,b.id),'group',a.grp,'idea',a.idea)), '[]'::jsonb)
 into delta
 from before_ideas b full join after_ideas a using (portfolio,id)
 where (a.grp,a.idea) is distinct from (b.grp,b.idea);
 insert into public.desk_planner_events(user_id,revision,changes)
 values (NEW.user_id,NEW.revision,delta)
 on conflict(user_id) do update set revision=excluded.revision,changes=excluded.changes;
 return NEW;
end;
$$;
revoke all on function public.emit_desk_planner_event() from public,anon,authenticated;
create trigger desk_planner_emit_change after insert or update of revision
 on public.desk_planner_boards for each row execute function public.emit_desk_planner_event();
alter publication supabase_realtime add table public.desk_planner_events;

-- One atomic, revision-checked patch; an ordinary concurrency conflict is a
-- structured result, not a Postgres exception. No risk or ledger writes.
create or replace function public.patch_desk_planner_board(
 p_owner uuid,p_expected_revision bigint,p_changes jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 caller uuid := (select auth.uid());
 rev bigint;
 original jsonb;
 next_board jsonb;
 change jsonb;
 portfolio text;
 idea_id text;
 destination text;
 grp text;
 old_group text;
 old_idea jsonb;
 replacement jsonb;
 arr jsonb;
 idx integer;
 key text;
begin
 if caller is null or caller is distinct from p_owner then
  raise exception 'Planner board owner mismatch' using errcode='42501';
 end if;
 if not exists(select 1 from public.desk_snapshots where user_id=caller) then
  raise exception 'Desk account is not initialized' using errcode='42501';
 end if;
 if p_expected_revision is null or p_expected_revision<0
  or jsonb_typeof(p_changes) is distinct from 'array'
  or octet_length(p_changes::text)>1000000 then
  raise exception 'Invalid planner patch' using errcode='22023';
 end if;

 select b.revision,b.board into rev,original from public.desk_planner_boards b where b.user_id=caller for update;
 rev:=coalesce(rev,0);
 if rev<>p_expected_revision then
  return jsonb_build_object('ok',false,'revision',rev);
 end if;
 next_board:=coalesce(original,'{"accounts":{},"savedIdeas":{}}'::jsonb);
 for change in select value from jsonb_array_elements(p_changes) loop
  portfolio:=change->>'portfolio'; idea_id:=change->>'id'; destination:=change->>'group';
  if coalesce(length(portfolio),0) not between 1 and 160
   or coalesce(length(idea_id),0) not between 1 and 160
   or not(change ? 'group')
   or (destination is not null and destination not in ('accounts','savedIdeas')) then
   raise exception 'Invalid planner idea identity' using errcode='22023';
  end if;
  old_group:=null;old_idea:=null;
  foreach grp in array array['accounts','savedIdeas'] loop
   select x.value into replacement from jsonb_array_elements(coalesce(next_board#>array[grp,portfolio],'[]'::jsonb)) x where x.value->>'id'=idea_id;
   if found then
    if old_group is not null then raise exception 'Duplicated planner idea' using errcode='22023';end if;
    old_group:=grp;old_idea:=replacement;
   end if;
  end loop;
  if destination is null then replacement:=null;
  elsif change ? 'idea' then
   replacement:=change->'idea';
  else
   if old_group is distinct from destination or jsonb_typeof(change->'set') is distinct from 'object'
     or jsonb_typeof(change->'unset') is distinct from 'array' then
    raise exception 'Invalid planner field patch' using errcode='22023';
   end if;
   replacement:=old_idea||(change->'set');
   for key in select jsonb_array_elements_text(change->'unset') loop
    replacement:=replacement-key;
   end loop;
  end if;
  if destination is not null and (jsonb_typeof(replacement) is distinct from 'object' or replacement->>'id' is distinct from idea_id) then
   raise exception 'Invalid planner idea' using errcode='22023';
  end if;
  foreach grp in array array['accounts','savedIdeas'] loop
   arr:=coalesce(next_board#>array[grp,portfolio],'[]'::jsonb);
   select (ord-1)::integer into idx from jsonb_array_elements(arr) with ordinality x(value,ord) where x.value->>'id'=idea_id;
   if grp=destination then
    if idx is null then arr:=arr||jsonb_build_array(replacement);
    else arr:=jsonb_set(arr,array[idx::text],replacement,false);end if;
   elsif idx is not null then arr:=arr-idx;
   end if;
   if grp='accounts' and jsonb_array_length(arr)>8 then
    raise exception 'Too many active ideas' using errcode='22023';
   end if;
   if jsonb_array_length(arr)=0 then next_board:=next_board#-array[grp,portfolio];
   else next_board:=jsonb_set(next_board,array[grp,portfolio],arr,true);end if;
  end loop;
 end loop;
 if octet_length(next_board::text)>1000000 then raise exception 'Planner board too large' using errcode='22023';end if;
 if next_board is not distinct from original or (rev=0 and jsonb_array_length(p_changes)=0) then
  return jsonb_build_object('ok',true,'revision',rev);
 end if;
 if rev=0 then
  insert into public.desk_planner_boards(user_id,revision,board) values(caller,1,next_board)
  on conflict(user_id) do nothing returning revision into rev;
  if rev is null then
   select b.revision into rev from public.desk_planner_boards b where b.user_id=caller;
   return jsonb_build_object('ok',false,'revision',rev);
  end if;
 else
  update public.desk_planner_boards b set revision=b.revision+1,board=next_board,updated_at=now()
   where b.user_id=caller returning b.revision into rev;
 end if;
 return jsonb_build_object('ok',true,'revision',rev);
end;
$$;
revoke all on function public.patch_desk_planner_board(uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.patch_desk_planner_board(uuid,bigint,jsonb) to authenticated;

-- Fresh POST snapshot for first connection/recovery, using existing owner RLS.
-- Avoid serving a cached GET revision after a write from another device.
create or replace function public.read_desk_planner_board(p_owner uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('revision',revision,'board',board)
 from public.desk_planner_boards
 where user_id=p_owner and user_id=(select auth.uid())
$$;
revoke all on function public.read_desk_planner_board(uuid) from public,anon,authenticated;
grant execute on function public.read_desk_planner_board(uuid) to authenticated;
notify pgrst,'reload schema';
