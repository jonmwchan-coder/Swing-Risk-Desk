-- Synthetic broker execution preservation fixture; no production ledger rows.
do $broker_protection$
declare
 buy jsonb:='{"id":"broker-buy","date":"2026-12-11","time":"10:00:00","qty":2,"price":1.4,"fee":1.25,"fx":1.4,"broker":{"sourceKey":"ibkr-buy","raw":{"ExecutionID":"buy","Price":"1.4","Quantity":"2"}}}';
 sale jsonb:='{"id":"broker-sell","date":"2026-12-11","time":"10:05:00","qty":1,"price":0.4,"fee":1.25,"fx":1.4,"broker":{"sourceKey":"ibkr-sell","raw":{"ExecutionID":"sell","Price":"0.4","Quantity":"1"}}}';
 buy2 jsonb:='{"id":"broker-buy2","date":"2026-12-11","time":"10:10:00","qty":1,"price":1.4,"fee":1,"fx":1.4,"broker":{"sourceKey":"ibkr-buy2","raw":{"ExecutionID":"buy2"}}}';
 p jsonb; q jsonb; base jsonb; next jsonb; ar jsonb; field text; mutated jsonb;
begin
 p:=jsonb_build_object('id','pos-a','accountId','cash','ticker','SPXW','optionType','Put','strike',7050,'expiry','2026-12-11','fills',jsonb_build_array(buy),'exits',jsonb_build_array(sale),'journalEntries','[]'::jsonb,'planHistory','[]'::jsonb);
 q:=p||jsonb_build_object('id','pos-b','fills',jsonb_build_array(buy2),'exits','[]'::jsonb);
 base:=jsonb_build_object('positions',jsonb_build_array(p,q),'archive','[]'::jsonb,'adjustments','[]'::jsonb,'accounts',jsonb_build_array(jsonb_build_object('id','cash')));
 if not bridge_fixture_return.desk_preserves_history(base,base) then raise exception 'unchanged state refused';end if;
 ar:=jsonb_build_object('id','archive-position','kind','position','positionId','pos-a','record',p);
 next:=base||jsonb_build_object('positions',jsonb_build_array(q),'archive',jsonb_build_array(ar));
 if bridge_fixture_return.desk_preserves_history(base,next) then raise exception 'verified position archive allowed';end if;
 ar:=jsonb_build_object('id','archive-exit','kind','transaction','positionId','pos-a','record',jsonb_build_object('side','SELL','tx',sale));
 next:=jsonb_set(base,'{positions,0,exits}','[]'::jsonb)||jsonb_build_object('archive',jsonb_build_array(ar));
 if bridge_fixture_return.desk_preserves_history(base,next) then raise exception 'verified losing exit archive allowed';end if;
 foreach field in array array['qty','price','fee','fx','date','time','broker'] loop
  mutated:=jsonb_set(buy,array[field],'"changed"'::jsonb);
  next:=jsonb_set(base,'{positions,0,fills,0}',mutated);
  if bridge_fixture_return.desk_preserves_history(base,next) then raise exception 'verified % changed',field;end if;
 end loop;
 next:=jsonb_set(base,'{positions,0,accountId}','"other"'::jsonb);
 if bridge_fixture_return.desk_preserves_history(base,next) then raise exception 'verified account changed';end if;
 next:=jsonb_set(base,'{positions,0,strike}','7060'::jsonb);
 if bridge_fixture_return.desk_preserves_history(base,next) then raise exception 'verified strike changed';end if;
 next:=jsonb_set(base,'{positions,0,optionType}','"Call"'::jsonb);
 if bridge_fixture_return.desk_preserves_history(base,next) then raise exception 'verified option right changed';end if;
 next:=jsonb_set(base,'{positions,0,fills}',jsonb_build_array(buy,buy));
 if bridge_fixture_return.desk_preserves_history(base,next) then raise exception 'duplicate verified execution accepted';end if;
 next:=jsonb_set(base,'{positions,0,exits,0}',sale||jsonb_build_object('reason','Stop','notes','Context only','annotationEditedAt','2026-12-11T20:00:00Z'));
 if not bridge_fixture_return.desk_preserves_history(base,next) then raise exception 'valid annotation refused';end if;
 ar:=jsonb_build_object('id','merge-source','kind','position','positionId','pos-b','record',q,'mergedIntoPositionId','pos-a');
 next:=base||jsonb_build_object('positions',jsonb_build_array(jsonb_set(p,'{fills}',jsonb_build_array(buy,buy2))),'archive',jsonb_build_array(ar));
 if not bridge_fixture_return.desk_preserves_history(base,next) then raise exception 'valid immutable merge refused';end if;
 if bridge_fixture_return.desk_preserves_history(next,jsonb_set(next,'{archive,0,record,fills,0,price}','9'::jsonb)) then raise exception 'archived broker execution rewrite accepted';end if;
end $broker_protection$;
