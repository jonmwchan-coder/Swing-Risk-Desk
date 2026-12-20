-- This fixture MUST remain a rolled-back transaction; never commit synthetic changes.
begin;
do $test$
declare owner uuid; initial bigint; current_rev bigint; outcome jsonb; board jsonb; event_changes jsonb;
begin
 select user_id,revision into strict owner,initial from public.desk_planner_boards;
 perform set_config('request.jwt.claim.sub',owner::text,true);
 execute 'set local role authenticated';
 select public.patch_desk_planner_board(owner,initial,'[{"portfolio":"__planner_regression_fixture__","id":"fixture","group":"accounts","idea":{"id":"fixture","name":"test","ticker":"TEST"}}]'::jsonb) into outcome;
 if not (outcome->>'ok')::boolean or (outcome->>'revision')::bigint<>initial+1 then raise exception 'insert patch failed %',outcome;end if;
 current_rev:=initial+1;
 select changes into event_changes from public.desk_planner_events where user_id=owner and revision=current_rev;
 if jsonb_array_length(event_changes)<>1 or event_changes#>>'{0,idea,id}'<>'fixture' then raise exception 'event wrong %',event_changes;end if;
 select public.patch_desk_planner_board(owner,initial,'[{"portfolio":"__planner_regression_fixture__","id":"fixture","group":null}]'::jsonb) into outcome;
 if (outcome->>'ok')::boolean or (outcome->>'revision')::bigint<>current_rev then raise exception 'stale patch accepted %',outcome;end if;
 select public.patch_desk_planner_board(owner,current_rev,'[{"portfolio":"__planner_regression_fixture__","id":"fixture","group":"accounts","set":{"name":"changed"},"unset":[]}]'::jsonb) into outcome;
 current_rev:=current_rev+1;
 select b.board into board from public.desk_planner_boards b where user_id=owner;
 if board#>>'{accounts,__planner_regression_fixture__,0,name}'<>'changed' or board#>>'{accounts,__planner_regression_fixture__,0,ticker}'<>'TEST' then raise exception 'partial update failed';end if;
 select public.patch_desk_planner_board(owner,current_rev,'[{"portfolio":"__planner_regression_fixture__","id":"fixture","group":null}]'::jsonb) into outcome;
 current_rev:=current_rev+1;
 select public.read_desk_planner_board(owner) into outcome;
 if (outcome->>'revision')::bigint<>current_rev or outcome#>'{board,accounts,__planner_regression_fixture__}' is not null then raise exception 'delete/read failed';end if;
 select public.patch_desk_planner_board(owner,current_rev,'[]'::jsonb) into outcome;
 if (outcome->>'revision')::bigint<>current_rev then raise exception 'noop incremented';end if;
 begin
  perform public.patch_desk_planner_board('11111111-1111-1111-1111-111111111111',0,'[]'::jsonb);
  raise exception 'other user accepted';
 exception when insufficient_privilege then null; end;
 reset role;
end
$test$;

rollback;
