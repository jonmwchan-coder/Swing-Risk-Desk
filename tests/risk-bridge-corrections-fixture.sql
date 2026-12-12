do $correction$
declare
 desk uuid:='11111111-1111-4111-8111-111111111111'; market uuid:='22222222-2222-4222-8222-222222222222';
 day text:=((clock_timestamp() at time zone 'America/Toronto')::date)::text;
 ident text:='market-state:v1:'||market::text||':fixture-g'; newid text:=ident||':rev:correction-1';
 a jsonb; oldpos jsonb; newpos jsonb; oldsig jsonb; newsig jsonb; oldreceipt jsonb; newreceipt jsonb; ar jsonb; st jsonb; afterstate jsonb; ret jsonb; rejected boolean;
begin
 a:=jsonb_build_object('id','cash','portfolioType','0dte','fx',1.4,'buyFeePerContractUsd',1,'riskPct',4,'perTradeRiskPct',2,'intradaySessions',jsonb_build_array(jsonb_build_object('date',day,'equityCad',3000,'riskPct',4,'perTradeRiskPct',2)));
 oldsig:=jsonb_build_object('identity',ident,'marketAccountKey','IBKR 0DTE','portfolioId','cash','ticker','SPXW','optionType','Call','strike',6700,'expiry',day,'date',day,'time','00:00:00','qty',1,'price',1.4,'stressPct',40,'lotto',false,'plannedLossPct',null,'plannedPremiumUsd',1.4,'underlyingAtEntry',null);
 oldpos:=jsonb_build_object('id',ident,'externalId',ident,'accountId','cash','source','Market State 0DTE provisional','ideaId','0DTE-'||day||'-SPXW','ticker','SPXW','optionType','Call','strike',6700,'expiry',day,'stressPct',40,'plannedLossPct',null,'fixedReserveCad',null,'underlyingInvalidation','','targetLevels','','notes','','journalEntries','[]'::jsonb,'planHistory','[]'::jsonb,'fills',jsonb_build_array(jsonb_build_object('id',ident||':fill','date',day,'time','00:00:00','qty',1,'price',1.4,'fee',1,'fx',1.4,'feeEstimated',true,'underlyingAtEntry',null)),'exits','[]'::jsonb);
 oldreceipt:=jsonb_build_object('identity',ident,'signature',oldsig::text,'portfolioId','cash','marketAccountKey','IBKR 0DTE','sourceRevision',9,'status','accepted','positionId',ident);
 ar:=jsonb_build_object('id','return-1','kind','position','positionId',ident,'record',oldpos,'marketStateReturn',true,'intradayUndo',true,'date',clock_timestamp());
 st:=jsonb_build_object('revision',10,'accounts',jsonb_build_array(a),'positions','[]'::jsonb,'archive',jsonb_build_array(ar),'adjustments','[]'::jsonb);
 insert into bridge_fixture_1211.desk_snapshots(user_id,revision,state) values(desk,10,st);
 insert into bridge_fixture_1211.risk_bridge_links(market_owner,market_account_key,desk_owner,portfolio_id) values(market,'IBKR 0DTE',desk,'cash');
 insert into bridge_fixture_1211.risk_bridge_receipts(identity,market_owner,market_account_key,desk_owner,portfolio_id,receipt) values(ident,market,'IBKR 0DTE',desk,'cash',oldreceipt);
 newsig:=oldsig||jsonb_build_object('strike',6710,'price',1.6);
 newpos:=oldpos||jsonb_build_object('id',newid,'externalId',newid,'strike',6710,'fills',jsonb_build_array(oldpos->'fills'->0||jsonb_build_object('id',newid||':fill','price',1.6)));
 newreceipt:=oldreceipt||jsonb_build_object('signature',newsig::text,'sourceRevision',10,'positionId',newid,'entryRevisionId','correction-1','previousPositionId',ident);
 if bridge_fixture_1211.risk_bridge_correct(market,'IBKR 0DTE','cash',1,9,newreceipt||jsonb_build_object('sourceRevision',9),newpos,null,ident,'return-1')->>'status'<>'retry' then raise exception 'Stale correction accepted';end if;
 ret:=bridge_fixture_1211.risk_bridge_correct(market,'IBKR 0DTE','cash',1,10,newreceipt,newpos,null,ident,'return-1');
 if ret->>'status'<>'committed' then raise exception 'Returned correction failed';end if;
 select state into afterstate from bridge_fixture_1211.desk_snapshots where user_id=desk;
 if jsonb_array_length(afterstate->'positions')<>1 or afterstate->'positions'->0 is distinct from newpos or afterstate->'archive'->0->'record' is distinct from oldpos or afterstate->'archive'->0->>'marketStateSupersededBy'<>newid or afterstate->'accounts' is distinct from st->'accounts' then raise exception 'Correction did not preserve risk session and original position';end if;
 if (select count(*) from bridge_fixture_1211.risk_bridge_revision_history where identity=ident)<>1 then raise exception 'Missing revision audit';end if;
 if bridge_fixture_1211.risk_bridge_correct(market,'IBKR 0DTE','cash',1,10,newreceipt,newpos,null,ident,'return-1')->>'status'<>'retry' then raise exception 'Duplicate correction accepted';end if;
 rejected:=false;begin perform bridge_fixture_1211.risk_bridge_restore(market,'IBKR 0DTE','cash',1,11,ident,'return-1');exception when others then rejected:=true;end;
 -- An active current position may return retry; the obsolete return must never change the ledger.
 if (select state from bridge_fixture_1211.desk_snapshots where user_id=desk) is distinct from afterstate then raise exception 'Obsolete return changed ledger';end if;
 if bridge_fixture_1211.desk_preserves_history(afterstate,afterstate||jsonb_build_object('positions',jsonb_build_array(oldpos,newpos))) then raise exception 'Stale superseded position accepted';end if;
 if bridge_fixture_1211.desk_preserves_history(afterstate,jsonb_set(afterstate,'{archive,0}',(afterstate->'archive'->0)-'marketStateSupersededBy')) then raise exception 'Supersession marker removed';end if;
 if has_function_privilege('authenticated','bridge_fixture_1211.risk_bridge_correct(uuid,text,text,bigint,bigint,jsonb,jsonb,text,text,text)','EXECUTE') or has_table_privilege('service_role','bridge_fixture_1211.risk_bridge_revision_history','DELETE') then raise exception 'Correction ACL failure';end if;
end $correction$;
