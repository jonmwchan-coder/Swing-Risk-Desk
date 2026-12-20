-- Transaction-safe production verification; all fixture writes and event
-- changes roll back in a subtransaction. No real planner data is changed.
do $test$
declare
  owner_id uuid; original_rev bigint; original_board jsonb;
  check_rev bigint; check_board jsonb; outcome jsonb; changes jsonb;
  fixture text := '__retirement_test_' || gen_random_uuid()::text;
  refusal bigint; rev bigint;
begin
  select user_id,revision,board into strict owner_id,original_rev,original_board
  from public.desk_planner_boards limit 1 for update;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  execute 'set local role authenticated';
  refusal:=public.save_desk_planner_board(owner_id,original_rev,'{"accounts":{},"savedIdeas":{}}'::jsonb);
  if refusal is distinct from -1 or current_setting('response.status',true) is distinct from '410' then raise exception 'Legacy matching revision not rejected'; end if;
  refusal:=public.save_desk_planner_board(owner_id,original_rev-1,'{"accounts":{},"savedIdeas":{}}'::jsonb);
  if refusal is distinct from -1 or current_setting('response.status',true) is distinct from '410' then raise exception 'Legacy stale revision not rejected'; end if;
  perform set_config('response.status','200',true);
  perform set_config('response.headers','[]',true);
  select revision,board into check_rev,check_board from public.desk_planner_boards where user_id=owner_id;
  if check_rev is distinct from original_rev or check_board is distinct from original_board then raise exception 'Legacy request mutated canonical board'; end if;
  begin
    outcome:=public.patch_desk_planner_board(owner_id,original_rev,jsonb_build_array(jsonb_build_object('portfolio',fixture,'id','fixture','group','accounts','idea',jsonb_build_object('id','fixture','name','test','activeBid',jsonb_build_object('premium',5.2,'quantity',1)))));
    rev:=original_rev+1;
    if outcome is distinct from jsonb_build_object('ok',true,'revision',rev) then raise exception 'Current patch failed'; end if;
    outcome:=public.read_desk_planner_board(owner_id);
    if (outcome#>>array['board','accounts',fixture,'0','activeBid','premium'])::numeric is distinct from 5.2 then raise exception 'Bid read failed'; end if;
    select e.changes into changes from public.desk_planner_events e where e.user_id=owner_id and e.revision=rev;
    if changes#>>'{0,idea,id}' is distinct from 'fixture' or (changes#>>'{0,idea,activeBid,quantity}')::integer is distinct from 1 then raise exception 'Realtime delta not generated';end if;
    outcome:=public.patch_desk_planner_board(owner_id,original_rev,'[]'::jsonb);
    if outcome is distinct from jsonb_build_object('ok',false,'revision',rev) then raise exception 'Current stale revision not rejected';end if;
    outcome:=public.patch_desk_planner_board(owner_id,rev,jsonb_build_array(jsonb_build_object('portfolio',fixture,'id','fixture','group','savedIdeas','idea',jsonb_build_object('id','fixture','name','saved'))));
    rev:=rev+1;
    if outcome is distinct from jsonb_build_object('ok',true,'revision',rev) then raise exception 'Save for later failed';end if;
    outcome:=public.read_desk_planner_board(owner_id);
    if outcome#>>array['board','savedIdeas',fixture,'0','name'] is distinct from 'saved' or outcome#>array['board','accounts',fixture] is not null then raise exception 'Saved idea move failed';end if;
    raise exception using errcode='ZX001',message='Rollback successful test fixture';
  exception when sqlstate 'ZX001' then null; end;
  select revision,board into check_rev,check_board from public.desk_planner_boards where user_id=owner_id;
  if check_rev is distinct from original_rev or check_board is distinct from original_board then raise exception 'Fixture was not rolled back'; end if;
  reset role;
end
$test$;
