-- Synthetic fixture. Run the return migration and history guard against an
-- isolated schema only. The harness replaces bridge_fixture_return below.
do $tests$
declare
 desk uuid:='11111111-1111-4111-8111-111111111111';
 market uuid:='22222222-2222-4222-8222-222222222222';
 ident text:='market-state:v1:'||market::text||':fixture-return';
 day text:='2026-12-11'; sig jsonb; pos jsonb; receipt jsonb; a jsonb; st jsonb; s jsonb; result jsonb; rid text; mode text; rejected boolean;
begin
 a:=jsonb_build_object('id','cash','portfolioType','0dte','brokerAccountId','fixture','fx',1.4,'intradaySessions',jsonb_build_array(jsonb_build_object('date',day,'equityCad',3000,'riskPct',4,'perTradeRiskPct',2)),'intradayLockouts',jsonb_build_array(jsonb_build_object('date',day,'mode','all-day','startMs',1797000000000,'untilMs',1797010000000)));
 sig:=jsonb_build_object('identity',ident,'marketAccountKey','IBKR 0DTE','portfolioId','cash','ticker','SPXW','optionType','Put','strike',7050,'expiry',day,'date',day,'time','14:59:00','qty',1,'price',1.4,'stressPct',40,'lotto',false,'plannedLossPct',null);
 pos:=jsonb_build_object('id',ident,'externalId',ident,'accountId','cash','source','Market State 0DTE provisional','ticker','SPXW','optionType','Put','strike',7050,'expiry',day,'stressPct',40,'plannedLossPct',null,'fixedReserveCad',null,'fills',jsonb_build_array(jsonb_build_object('id',ident||':fill','date',day,'time','14:59:00','qty',1,'price',1.4,'fee',1,'fx',1.4)),'exits','[]'::jsonb,'journalEntries','[]'::jsonb,'planHistory','[]'::jsonb);
 receipt:=jsonb_build_object('identity',ident,'signature',sig::text,'portfolioId','cash','marketAccountKey','IBKR 0DTE','sourceRevision',9,'status','accepted','positionId',ident);
 st:=jsonb_build_object('revision',10,'accounts',jsonb_build_array(a,jsonb_build_object('id','swing','portfolioType','swing')),'positions',jsonb_build_array(pos),'archive','[]'::jsonb,'adjustments','[]'::jsonb);
 insert into bridge_fixture_return.risk_bridge_control(singleton,enabled) values(true,true);
 insert into bridge_fixture_return.desk_snapshots(user_id,revision,state) values(desk,10,st);
 insert into bridge_fixture_return.risk_bridge_links(market_owner,market_account_key,desk_owner,portfolio_id,version,enabled) values(market,'IBKR 0DTE',desk,'cash',1,true);
 insert into bridge_fixture_return.risk_bridge_receipts(identity,market_owner,market_account_key,desk_owner,portfolio_id,receipt) values(ident,market,'IBKR 0DTE',desk,'cash',receipt);
 if bridge_fixture_return.risk_bridge_return(market,'IBKR 0DTE','cash',1,9,ident,ident,null,sig::text)->>'status' is distinct from 'retry' then raise exception 'stale revision accepted';end if;
 if bridge_fixture_return.risk_bridge_return(market,'IBKR 0DTE','cash',2,10,ident,ident,null,sig::text)->>'status' is distinct from 'retry' then raise exception 'stale mapping accepted';end if;
 foreach mode in array array['wrong receipt','broker','exit','historical exit','changed price','duplicate lineage','matching brokerage','unresolved import'] loop
  s:=st;
  if mode='broker' then s:=jsonb_set(s,'{positions,0,fills,0,broker}',jsonb_build_object('sourceKey','ibkr-test'));
  elsif mode='exit' then s:=jsonb_set(s,'{positions,0,exits}',jsonb_build_array(jsonb_build_object('id','exit')));
  elsif mode='historical exit' then s:=jsonb_set(s,'{archive}',jsonb_build_array(jsonb_build_object('id','exit-old','kind','transaction','positionId',ident,'record',jsonb_build_object('side','SELL','tx',jsonb_build_object('id','exit')))));
  elsif mode='changed price' then s:=jsonb_set(s,'{positions,0,fills,0,price}','1.6'::jsonb);
  elsif mode='duplicate lineage' then s:=jsonb_set(s,'{positions}',s->'positions'||jsonb_build_array(pos||jsonb_build_object('id',ident||':rev:other')));
  elsif mode='matching brokerage' then s:=jsonb_set(s,'{positions}',s->'positions'||jsonb_build_array(jsonb_set(pos||jsonb_build_object('id','broker','externalId','broker'),'{fills,0,broker}',jsonb_build_object('sourceKey','ibkr-test'))));
  elsif mode='unresolved import' then insert into bridge_fixture_return.risk_bridge_imports(market_owner,import_id,market_account_key,desk_owner,portfolio_id,report) values(market,'risk-bridge-import-'||repeat('a',64),'IBKR 0DTE',desk,'cash','{"status":"review"}');
  end if;
  update bridge_fixture_return.desk_snapshots set state=s where user_id=desk;
  rejected:=false;
  begin
   perform bridge_fixture_return.risk_bridge_return(market,'IBKR 0DTE','cash',1,10,ident,ident,case when mode='wrong receipt' then 'wrong-revision' else null end,sig::text);
  exception when others then rejected:=true;end;
  if not rejected then raise exception 'unsafe % accepted',mode;end if;
  if (select state from bridge_fixture_return.desk_snapshots where user_id=desk) is distinct from s then raise exception 'unsafe % changed state',mode;end if;
  if (select revision from bridge_fixture_return.desk_snapshots where user_id=desk)<>10 then raise exception 'unsafe % changed revision',mode;end if;
  if mode='unresolved import' then update bridge_fixture_return.risk_bridge_imports set verified_at=clock_timestamp() where import_id='risk-bridge-import-'||repeat('a',64);end if;
 end loop;
 update bridge_fixture_return.desk_snapshots set state=st where user_id=desk;
 result:=bridge_fixture_return.risk_bridge_return(market,'IBKR 0DTE','cash',1,10,ident,ident,null,sig::text);
 if result->>'status' is distinct from 'committed' or (result->>'ledgerRevision')::int<>11 then raise exception 'valid return failed: %',result;end if;
 rid:=result->>'returnId';
 select state into s from bridge_fixture_return.desk_snapshots where user_id=desk;
 if s->'positions' is distinct from '[]'::jsonb or jsonb_array_length(s->'archive')<>1 or s->'archive'->0->'record' is distinct from pos or s->'accounts' is distinct from st->'accounts' or (s->>'revision')::int<>11 then raise exception 'return did not preserve accounts/history';end if;
 if (select r.receipt from bridge_fixture_return.risk_bridge_receipts r where identity=ident) is distinct from receipt then raise exception 'receipt altered';end if;
 result:=bridge_fixture_return.risk_bridge_return(market,'IBKR 0DTE','cash',1,10,ident,ident,null,sig::text);
 if result->>'status' is distinct from 'replayed' or result->>'returnId' is distinct from rid then raise exception 'duplicate return not idempotent';end if;
 if (select state from bridge_fixture_return.desk_snapshots where user_id=desk) is distinct from s then raise exception 'duplicate mutated ledger';end if;
 -- Simulate a later acknowledged restore. Old return token must not affect it.
 update bridge_fixture_return.desk_snapshots set revision=12,state=jsonb_set(s||jsonb_build_object('positions',jsonb_build_array(pos),'revision',12),'{archive,0,restoredAt}',to_jsonb('2026-12-11T20:00:00Z'::text)) where user_id=desk;
 if bridge_fixture_return.risk_bridge_return(market,'IBKR 0DTE','cash',1,10,ident,ident,null,sig::text)->>'status' is distinct from 'retry' then raise exception 'old activation accepted';end if;
 if (select revision from bridge_fixture_return.desk_snapshots where user_id=desk)<>12 then raise exception 'old activation mutated ledger';end if;
 if has_function_privilege('authenticated','bridge_fixture_return.risk_bridge_return(uuid,text,text,bigint,bigint,text,text,text,text)','EXECUTE') or has_function_privilege('anon','bridge_fixture_return.risk_bridge_return(uuid,text,text,bigint,bigint,text,text,text,text)','EXECUTE') or not has_function_privilege('service_role','bridge_fixture_return.risk_bridge_return(uuid,text,text,bigint,bigint,text,text,text,text)','EXECUTE') then raise exception 'invalid function permissions';end if;
end $tests$;
