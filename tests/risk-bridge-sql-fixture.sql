begin;

create schema bridge_fixture_1211;
create table bridge_fixture_1211.desk_snapshots(user_id uuid primary key,revision bigint not null,state jsonb not null,updated_at timestamptz not null default now());



-- Disabled-by-default infrastructure. No changes to existing records.
create table bridge_fixture_1211.risk_bridge_control (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false
);
insert into bridge_fixture_1211.risk_bridge_control(singleton,enabled) values(true,false);
alter table bridge_fixture_1211.risk_bridge_control enable row level security;
revoke all on bridge_fixture_1211.risk_bridge_control from public,anon,authenticated,service_role;
create function bridge_fixture_1211.risk_bridge_enabled() returns boolean
language sql security definer set search_path='' stable as $$
 select coalesce((select enabled from bridge_fixture_1211.risk_bridge_control where singleton),false)
$$;
revoke all on function bridge_fixture_1211.risk_bridge_enabled() from public,anon,authenticated,service_role;
grant execute on function bridge_fixture_1211.risk_bridge_enabled() to service_role;
create table bridge_fixture_1211.risk_bridge_links (
 market_owner uuid not null, market_account_key text not null,
 desk_owner uuid not null, portfolio_id text not null,
 version bigint not null default 1 check(version>0), enabled boolean not null default true,
 linked_at timestamptz not null default now(),
 primary key(market_owner,market_account_key), unique(desk_owner,portfolio_id),
 check(length(market_account_key) between 1 and 150 and market_account_key=btrim(market_account_key)),
 check(portfolio_id ~ '^[A-Za-z0-9_-]{1,120}$')
);
create table bridge_fixture_1211.risk_bridge_codes (
 code_hash text primary key, desk_owner uuid not null, portfolio_id text not null,
 expires_at timestamptz not null, redeemed_at timestamptz,
 market_owner uuid, market_account_key text,
 check((redeemed_at is null and market_owner is null and market_account_key is null) or
 (redeemed_at is not null and market_owner is not null and market_account_key is not null))
);
create table bridge_fixture_1211.risk_bridge_receipts (
 identity text primary key, market_owner uuid not null, market_account_key text not null,
 desk_owner uuid not null, portfolio_id text not null, receipt jsonb not null,
 created_at timestamptz not null default now(),
 foreign key(market_owner,market_account_key) references bridge_fixture_1211.risk_bridge_links(market_owner,market_account_key) on delete restrict,
 check(receipt->>'status' in ('accepted','review') and receipt->>'identity'=identity)
);
alter table bridge_fixture_1211.risk_bridge_links enable row level security;
alter table bridge_fixture_1211.risk_bridge_codes enable row level security;
alter table bridge_fixture_1211.risk_bridge_receipts enable row level security;
revoke all on bridge_fixture_1211.risk_bridge_links,bridge_fixture_1211.risk_bridge_codes,bridge_fixture_1211.risk_bridge_receipts from public,anon,authenticated,service_role;
-- These functions are accessible only to the trusted Desk server. Its Edge
-- handler verifies the correct Supabase project's session before passing IDs.
create function bridge_fixture_1211.risk_bridge_portfolios(p_desk_owner uuid) returns jsonb
language sql security definer set search_path='' stable as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',a->>'id','name',a->>'name')),'[]'::jsonb)
 from bridge_fixture_1211.desk_snapshots d cross join lateral jsonb_array_elements(d.state->'accounts') a
 where d.user_id=p_desk_owner and a->>'portfolioType'='0dte'
$$;
create function bridge_fixture_1211.risk_bridge_issue(p_desk_owner uuid,p_portfolio_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare code text; expiry timestamptz:=clock_timestamp()+interval '10 minutes';
begin
 if not bridge_fixture_1211.risk_bridge_enabled() then raise exception 'Risk bridge disabled'; end if;
 if p_desk_owner is null or not exists(select 1 from bridge_fixture_1211.desk_snapshots d cross join lateral jsonb_array_elements(d.state->'accounts') a where d.user_id=p_desk_owner and a->>'id'=p_portfolio_id and a->>'portfolioType'='0dte') then raise exception 'Eligible portfolio not found'; end if;
 if exists(select 1 from bridge_fixture_1211.risk_bridge_links l where l.desk_owner=p_desk_owner and l.portfolio_id=p_portfolio_id) then raise exception 'Portfolio already linked; review existing connection'; end if;
 code:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 insert into bridge_fixture_1211.risk_bridge_codes(code_hash,desk_owner,portfolio_id,expires_at) values(encode(sha256(convert_to(code,'UTF8')),'hex'),p_desk_owner,p_portfolio_id,expiry);
 return jsonb_build_object('code',code,'expiresAt',expiry);
end $$;
create function bridge_fixture_1211.risk_bridge_redeem(p_market_owner uuid,p_market_account_key text,p_code text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c bridge_fixture_1211.risk_bridge_codes%rowtype; l bridge_fixture_1211.risk_bridge_links%rowtype;
begin
 if not bridge_fixture_1211.risk_bridge_enabled() then raise exception 'Risk bridge disabled'; end if;
 if p_market_owner is null or p_market_account_key is null or length(p_market_account_key) not between 1 and 150 or p_market_account_key<>btrim(p_market_account_key) or p_code is null or p_code !~ '^[a-f0-9]{64}$' then raise exception 'Invalid pairing request'; end if;
 select * into c from bridge_fixture_1211.risk_bridge_codes where code_hash=encode(sha256(convert_to(p_code,'UTF8')),'hex') for update;
 if not found or c.expires_at<clock_timestamp() then raise exception 'Pairing code invalid or expired'; end if;
 if c.redeemed_at is not null and (c.market_owner is distinct from p_market_owner or c.market_account_key is distinct from p_market_account_key) then raise exception 'Pairing code already used'; end if;
 if not exists(select 1 from bridge_fixture_1211.desk_snapshots d cross join lateral jsonb_array_elements(d.state->'accounts') a where d.user_id=c.desk_owner and a->>'id'=c.portfolio_id and a->>'portfolioType'='0dte') then raise exception 'Eligible portfolio not found'; end if;
 select * into l from bridge_fixture_1211.risk_bridge_links where market_owner=p_market_owner and market_account_key=p_market_account_key for update;
 if found then
  if l.desk_owner<>c.desk_owner or l.portfolio_id<>c.portfolio_id or not l.enabled then raise exception 'Account already linked; review existing connection'; end if;
 else
  insert into bridge_fixture_1211.risk_bridge_links(market_owner,market_account_key,desk_owner,portfolio_id) values(p_market_owner,p_market_account_key,c.desk_owner,c.portfolio_id) returning * into l;
 end if;
 if c.redeemed_at is null then update bridge_fixture_1211.risk_bridge_codes set redeemed_at=clock_timestamp(),market_owner=p_market_owner,market_account_key=p_market_account_key where code_hash=c.code_hash; end if;
 return jsonb_build_object('marketAccountKey',l.market_account_key,'portfolioId',l.portfolio_id,'enabled',l.enabled,'mappingVersion',l.version);
end $$;
create function bridge_fixture_1211.risk_bridge_context(p_market_owner uuid,p_market_account_key text,p_record_id text default null) returns jsonb
language sql security definer set search_path='' stable as $$
 select jsonb_build_object(
 'link',jsonb_build_object('marketOwnerId',l.market_owner,'marketAccountKey',l.market_account_key,'deskOwnerId',l.desk_owner,'portfolioId',l.portfolio_id,'enabled',l.enabled),
 'mappingVersion',l.version,'state',d.state,'revision',d.revision,
 'receipt',(select r.receipt from bridge_fixture_1211.risk_bridge_receipts r where r.identity='market-state:v1:'||p_market_owner::text||':'||p_record_id and r.market_account_key=l.market_account_key and r.desk_owner=l.desk_owner and r.portfolio_id=l.portfolio_id),
 'unresolvedReceipts',(select count(*) from bridge_fixture_1211.risk_bridge_receipts r where r.market_owner=l.market_owner and r.market_account_key=l.market_account_key and (r.receipt->>'status'='review' or (r.receipt->>'status'='accepted' and not exists(select 1 from jsonb_array_elements(d.state->'positions') p where p->>'id'=r.receipt->>'positionId' and p->>'accountId'=l.portfolio_id) and not exists(select 1 from jsonb_array_elements(coalesce(d.state->'archive','[]'::jsonb)) ar where ar->>'positionId'=r.receipt->>'positionId' and ar->>'marketStateReturn'='true' and ar->>'restoredAt' is null and ar->>'redoDiscardedAt' is null)))))
 from bridge_fixture_1211.risk_bridge_links l join bridge_fixture_1211.desk_snapshots d on d.user_id=l.desk_owner
 where l.market_owner=p_market_owner and l.market_account_key=p_market_account_key and l.enabled and bridge_fixture_1211.risk_bridge_enabled()
$$;
create function bridge_fixture_1211.risk_bridge_disable(p_desk_owner uuid,p_portfolio_id text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 update bridge_fixture_1211.risk_bridge_links set enabled=false,version=version+1 where desk_owner=p_desk_owner and portfolio_id=p_portfolio_id and enabled;
 return found;
end $$;
create function bridge_fixture_1211.risk_bridge_commit(p_market_owner uuid,p_market_account_key text,p_portfolio_id text,p_mapping_version bigint,p_expected_revision bigint,p_receipt jsonb,p_position jsonb,p_session jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l bridge_fixture_1211.risk_bridge_links%rowtype; d bridge_fixture_1211.desk_snapshots%rowtype;
 ident text:=p_receipt->>'identity'; payload jsonb; a jsonb; idx int; old_session jsonb;
 expected_position jsonb; next_state jsonb; qty numeric; price numeric; fx numeric; fee numeric; stress numeric; fill_date date; fill_time time; kind text:=p_receipt->>'status';
begin
 if not exists(select 1 from bridge_fixture_1211.risk_bridge_control where singleton and enabled for share) then return jsonb_build_object('status','retry'); end if;
 if p_market_owner is null or p_expected_revision is null or p_mapping_version is null or p_receipt is null or pg_column_size(p_receipt)>32000 or ident is null or ident !~ ('^market-state:v1:'||p_market_owner::text||':[A-Za-z0-9_-]{1,120}$') or kind is null or kind not in ('accepted','review') then raise exception 'Invalid entry identity'; end if;
 perform pg_advisory_xact_lock(hashtextextended(ident,0));
 select * into l from bridge_fixture_1211.risk_bridge_links where market_owner=p_market_owner and market_account_key=p_market_account_key for update;
 if not found or not l.enabled or l.portfolio_id is distinct from p_portfolio_id or l.version<>p_mapping_version then return jsonb_build_object('status','retry'); end if;
 if exists(select 1 from bridge_fixture_1211.risk_bridge_receipts where identity=ident) then return jsonb_build_object('status','retry'); end if;
 select * into d from bridge_fixture_1211.desk_snapshots where user_id=l.desk_owner for update;
 if not found or d.revision<>p_expected_revision then return jsonb_build_object('status','retry'); end if;
 select value,(ordinality-1)::int into a,idx from jsonb_array_elements(d.state->'accounts') with ordinality where value->>'id'=l.portfolio_id;
 if a is null or a->>'portfolioType' is distinct from '0dte' or (select count(*) from jsonb_array_elements(d.state->'accounts') x where x->>'id'=l.portfolio_id)<>1 then raise exception 'Linked portfolio unavailable'; end if;
 if p_receipt->>'portfolioId' is distinct from l.portfolio_id or p_receipt->>'marketAccountKey' is distinct from l.market_account_key or (p_receipt->>'sourceRevision')::bigint is distinct from p_expected_revision then raise exception 'Receipt scope mismatch'; end if;
 payload:=(p_receipt->>'signature')::jsonb;
 if jsonb_typeof(payload) is distinct from 'object' or payload->>'identity' is distinct from ident or payload->>'portfolioId' is distinct from l.portfolio_id or payload->>'marketAccountKey' is distinct from l.market_account_key then raise exception 'Receipt signature scope mismatch'; end if;
 if kind='review' then
  if p_position is not null or p_session is not null or coalesce(p_receipt->>'reason','')='' then raise exception 'Review may not change ledger'; end if;
 else
  if p_position is null or p_receipt->>'positionId' is distinct from ident then raise exception 'Accepted position required'; end if;
  if jsonb_typeof(payload->'qty') is distinct from 'number' or jsonb_typeof(payload->'price') is distinct from 'number' or jsonb_typeof(payload->'strike') is distinct from 'number' or jsonb_typeof(payload->'stressPct') is distinct from 'number' or jsonb_typeof(payload->'lotto') is distinct from 'boolean' then raise exception 'Invalid execution values'; end if;
  qty:=(payload->>'qty')::numeric; price:=(payload->>'price')::numeric; stress:=(payload->>'stressPct')::numeric; fx:=(a->>'fx')::numeric;
  if coalesce(payload->>'ticker','') !~ '^[A-Z][A-Z0-9.-]{0,11}$' or coalesce(payload->>'optionType','') not in ('Call','Put') or (payload->>'strike')::numeric not between .001 and 99999.999 or mod((payload->>'strike')::numeric*1000,1)<>0 or qty not between 1 and 99999 or trunc(qty)<>qty or price not between .0001 and 100000 or stress not between 0 and 100 or fx is null or fx<=0 or fx>100 or (payload->>'lotto')::boolean and stress<>100 then raise exception 'Invalid execution values'; end if;
  if coalesce(payload->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or payload->>'expiry' is distinct from payload->>'date' or coalesce(payload->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$' then raise exception 'Invalid same-day expiry or time'; end if;
  fill_date:=(payload->>'date')::date;fill_time:=(payload->>'time')::time;
  if fill_date+fill_time>clock_timestamp() at time zone 'America/Toronto' then raise exception 'Execution cannot be in future'; end if;
  if payload->>'plannedLossPct' is not null and ((payload->>'plannedLossPct')::numeric not between 0 and 100) then raise exception 'Invalid planned loss'; end if;
  if payload->>'underlyingAtEntry' is not null and ((payload->>'underlyingAtEntry')::numeric not between .0001 and 100000000) then raise exception 'Invalid underlying price'; end if;
  fee:=case when coalesce(a->>'buyFeePerContractUsd','')='' then .77 when (a->>'buyFeePerContractUsd')::numeric between 0 and 1000 then (a->>'buyFeePerContractUsd')::numeric else .77 end;
  expected_position:=jsonb_build_object('id',ident,'externalId',ident,'accountId',l.portfolio_id,'source','Market State 0DTE provisional','ideaId','0DTE-'||(payload->>'date')||'-'||(payload->>'ticker'),'ticker',payload->>'ticker','optionType',payload->>'optionType','strike',payload->'strike','expiry',payload->>'expiry','stressPct',stress,'plannedLossPct',payload->'plannedLossPct','fixedReserveCad',null,'underlyingInvalidation','','targetLevels','','notes','','journalEntries','[]'::jsonb,'planHistory','[]'::jsonb,'fills',jsonb_build_array(jsonb_build_object('id',ident||':fill','date',payload->>'date','time',payload->>'time','qty',qty,'price',price,'fee',round(fee*qty,2),'fx',fx,'feeEstimated',true,'underlyingAtEntry',payload->'underlyingAtEntry')),'exits','[]'::jsonb);
  if p_position is distinct from expected_position then raise exception 'Only the validated additive position is permitted'; end if;
  if exists(select 1 from jsonb_array_elements(d.state->'positions') p where p->>'id'=ident or p->>'externalId'=ident or exists(select 1 from jsonb_array_elements(p->'fills') f where f->>'id'=ident||':fill')) or exists(select 1 from jsonb_array_elements(coalesce(d.state->'archive','[]'::jsonb)) ar where ar->'record'->>'id'=ident or ar->'record'->>'externalId'=ident or ar->'record'->'tx'->>'id'=ident||':fill') then raise exception 'Source identity already in ledger history'; end if;
  if exists(
   select 1 from (
    select p as pos from jsonb_array_elements(d.state->'positions') p
    union all select ar->'record' from jsonb_array_elements(coalesce(d.state->'archive','[]'::jsonb)) ar where ar->>'kind'='position'
   ) z cross join lateral jsonb_array_elements(z.pos->'fills') f
   where (z.pos->>'accountId'=l.portfolio_id or (coalesce(a->>'brokerAccountId','')<>'' and exists(select 1 from jsonb_array_elements(d.state->'accounts') aa where aa->>'id'=z.pos->>'accountId' and aa->>'brokerAccountId'=a->>'brokerAccountId')))
   and (case when z.pos->>'ticker'='SPX' then 'SPXW' else z.pos->>'ticker' end)=(case when payload->>'ticker'='SPX' then 'SPXW' else payload->>'ticker' end)
   and z.pos->>'expiry'=payload->>'expiry' and (z.pos->>'strike')::numeric=(payload->>'strike')::numeric
   and f->>'date'=payload->>'date' and (f->>'qty')::numeric=qty and abs((f->>'price')::numeric-price)<=.0100001
   and abs(extract(epoch from (f->>'time')::time-fill_time))<=180
  ) then return jsonb_build_object('status','retry'); end if;
  select s into old_session from jsonb_array_elements(coalesce(a->'intradaySessions','[]'::jsonb)) s where s->>'date'=payload->>'date';
  next_state:=d.state;
  if old_session is null then
   if p_session is null or fill_date<>(clock_timestamp() at time zone 'America/Toronto')::date or p_session->>'date' is distinct from payload->>'date' or jsonb_typeof(p_session->'equityCad') is distinct from 'number' or (p_session->>'equityCad')::numeric<=0 or (p_session->>'riskPct')::numeric is distinct from coalesce((a->>'riskPct')::numeric,3) or (p_session->>'perTradeRiskPct')::numeric is distinct from coalesce((a->>'perTradeRiskPct')::numeric,1.5) or p_session - array['date','equityCad','riskPct','perTradeRiskPct','createdAt']::text[] <> '{}'::jsonb then raise exception 'Invalid new daily session'; end if;
   next_state:=jsonb_set(next_state,array['accounts',idx::text,'intradaySessions'],coalesce(a->'intradaySessions','[]'::jsonb)||jsonb_build_array(p_session),true);
  elsif p_session is not null then raise exception 'Existing daily session cannot be replaced';
  end if;
  next_state:=next_state||jsonb_build_object('positions',(next_state->'positions')||jsonb_build_array(expected_position),'revision',coalesce((d.state->>'revision')::bigint,0)+1,'lastSavedAt',clock_timestamp());
  if pg_column_size(next_state)>15000000 or not app_private.desk_preserves_history(d.state,next_state) then raise exception 'History or size protection rejected entry'; end if;
  update bridge_fixture_1211.desk_snapshots set state=next_state,revision=d.revision+1,updated_at=clock_timestamp() where user_id=d.user_id and revision=d.revision;
  if not found then raise exception 'Concurrent ledger update'; end if;
 end if;
 insert into bridge_fixture_1211.risk_bridge_receipts(identity,market_owner,market_account_key,desk_owner,portfolio_id,receipt) values(ident,p_market_owner,p_market_account_key,l.desk_owner,l.portfolio_id,p_receipt);
 return jsonb_build_object('status','committed','receipt',p_receipt);
end $$;
revoke all on function bridge_fixture_1211.risk_bridge_portfolios(uuid),bridge_fixture_1211.risk_bridge_issue(uuid,text),bridge_fixture_1211.risk_bridge_redeem(uuid,text,text),bridge_fixture_1211.risk_bridge_context(uuid,text,text),bridge_fixture_1211.risk_bridge_disable(uuid,text),bridge_fixture_1211.risk_bridge_commit(uuid,text,text,bigint,bigint,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function bridge_fixture_1211.risk_bridge_portfolios(uuid),bridge_fixture_1211.risk_bridge_issue(uuid,text),bridge_fixture_1211.risk_bridge_redeem(uuid,text,text),bridge_fixture_1211.risk_bridge_context(uuid,text,text),bridge_fixture_1211.risk_bridge_disable(uuid,text),bridge_fixture_1211.risk_bridge_commit(uuid,text,text,bigint,bigint,jsonb,jsonb,jsonb) to service_role;

-- Resubmit ONLY an explicitly returned, unchanged provisional position. An
-- immutable return marker serves as the action identity; stale actions cannot
-- recreate entries after a later return. No new position ID is allocated.
create function bridge_fixture_1211.risk_bridge_restore(p_market_owner uuid,p_market_account_key text,p_portfolio_id text,p_mapping_version bigint,p_expected_revision bigint,p_identity text,p_return_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l bridge_fixture_1211.risk_bridge_links%rowtype; d bridge_fixture_1211.desk_snapshots%rowtype; r bridge_fixture_1211.risk_bridge_receipts%rowtype; a jsonb; ar jsonb; pos jsonb; idx int; n jsonb; f jsonb;
begin
 if not exists(select 1 from bridge_fixture_1211.risk_bridge_control where singleton and enabled for share) then return jsonb_build_object('status','retry'); end if;
 perform pg_advisory_xact_lock(hashtextextended(p_identity,0));
 select * into l from bridge_fixture_1211.risk_bridge_links where market_owner=p_market_owner and market_account_key=p_market_account_key for update;
 if not found or not l.enabled or l.portfolio_id is distinct from p_portfolio_id or l.version is distinct from p_mapping_version then return jsonb_build_object('status','retry');end if;
 select * into r from bridge_fixture_1211.risk_bridge_receipts where identity=p_identity and market_owner=l.market_owner and market_account_key=l.market_account_key and desk_owner=l.desk_owner and portfolio_id=l.portfolio_id;
 if not found or r.receipt->>'status' is distinct from 'accepted' or r.receipt->>'positionId' is distinct from p_identity then raise exception 'Original accepted identity required';end if;
 select * into d from bridge_fixture_1211.desk_snapshots where user_id=l.desk_owner for update;
 if not found or d.revision is distinct from p_expected_revision then return jsonb_build_object('status','retry');end if;
 select value into a from jsonb_array_elements(d.state->'accounts') where value->>'id'=l.portfolio_id and value->>'portfolioType'='0dte';
 if a is null then raise exception 'Portfolio unavailable';end if;
 if exists(select 1 from jsonb_array_elements(d.state->'positions') x where x->>'id'=p_identity or x->>'externalId'=p_identity) then return jsonb_build_object('status','retry');end if;
 select value,(ordinality-1)::int into ar,idx from jsonb_array_elements(coalesce(d.state->'archive','[]'::jsonb)) with ordinality where value->>'id'=p_return_id and value->>'positionId'=p_identity and value->>'kind'='position' and value->>'marketStateReturn'='true' and value->>'intradayUndo'='true' and value->>'restoredAt' is null and value->>'redoDiscardedAt' is null;
 if ar is null then raise exception 'Return identity no longer current';end if;
 pos:=ar->'record'; f:=pos->'fills'->0;
 if pos->>'id' is distinct from p_identity or pos->>'accountId' is distinct from l.portfolio_id or jsonb_array_length(pos->'fills')<>1 or jsonb_array_length(pos->'exits')<>0 or f->'broker'->>'sourceKey' is not null then raise exception 'Only the unchanged provisional entry may be restored';end if;
 if exists(select 1 from jsonb_array_elements(d.state->'archive') x where x->>'positionId'=p_identity and ((x->>'kind'='transaction' and x->'record'->>'side'='SELL') or (x->>'kind'='position' and jsonb_array_length(coalesce(x->'record'->'exits','[]'::jsonb))>0))) then raise exception 'Prior exit history must be reconciled';end if;
 -- Conservative overlap rule: another matching contract/strike (including
 -- a possible wrong option right) on that day is a review, never a duplicate.
 if exists(select 1 from jsonb_array_elements(d.state->'positions') p cross join lateral jsonb_array_elements(p->'fills') t
 where (p->>'accountId'=l.portfolio_id or (coalesce(a->>'brokerAccountId','')<>'' and exists(select 1 from jsonb_array_elements(d.state->'accounts') aa where aa->>'id'=p->>'accountId' and aa->>'brokerAccountId'=a->>'brokerAccountId')))
 and (case when p->>'ticker'='SPX' then 'SPXW' else p->>'ticker' end)=(case when pos->>'ticker'='SPX' then 'SPXW' else pos->>'ticker' end)
 and p->>'expiry'=pos->>'expiry' and (p->>'strike')::numeric=(pos->>'strike')::numeric and (t->>'date'=f->>'date' or t->>'id'=f->>'id')) then raise exception 'Possible overlapping execution; review instead of restoring';end if;
 n:=jsonb_set(d.state,array['archive',idx::text,'restoredAt'],to_jsonb(clock_timestamp()),true);
 n:=n||jsonb_build_object('positions',(n->'positions')||jsonb_build_array(pos),'revision',coalesce((d.state->>'revision')::bigint,0)+1,'lastSavedAt',clock_timestamp());
 if not app_private.desk_preserves_history(d.state,n) then raise exception 'History protection rejected restore';end if;
 update bridge_fixture_1211.desk_snapshots set state=n,revision=d.revision+1,updated_at=clock_timestamp() where user_id=d.user_id and revision=d.revision;
 if not found then raise exception 'Concurrent ledger update';end if;
 return jsonb_build_object('status','committed');
end $$;
revoke all on function bridge_fixture_1211.risk_bridge_restore(uuid,text,text,bigint,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function bridge_fixture_1211.risk_bridge_restore(uuid,text,text,bigint,bigint,text,text) to service_role;

do $test$
declare desk uuid:='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; market uuid:='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; other uuid:='cccccccc-cccc-4ccc-8ccc-cccccccccccc'; day text:=((clock_timestamp() at time zone 'America/Toronto')::date)::text; ident text:='market-state:v1:'||market::text||':fixture-1'; code text; x jsonb; payload jsonb; receipt jsonb; p jsonb; s jsonb; orig jsonb; after_state jsonb; rejected boolean;
begin
 orig:=jsonb_build_object('revision',7,'accounts',jsonb_build_array(jsonb_build_object('id','cash','name','Fixture','portfolioType','0dte','fx',1.4,'riskPct',4,'perTradeRiskPct',2,'buyFeePerContractUsd',1,'intradaySessions','[]'::jsonb),jsonb_build_object('id','swing','portfolioType','swing')),'positions','[]'::jsonb,'archive','[]'::jsonb,'adjustments','[]'::jsonb);
 insert into bridge_fixture_1211.desk_snapshots(user_id,revision,state) values(desk,10,orig);
 if bridge_fixture_1211.risk_bridge_portfolios(desk)<> '[{"id":"cash","name":"Fixture"}]'::jsonb then raise exception 'Portfolio isolation failed'; end if;
 rejected:=false;begin perform bridge_fixture_1211.risk_bridge_issue(desk,'swing');exception when others then rejected:=true;end;if not rejected then raise exception 'Swing pairing accepted';end if;
 if bridge_fixture_1211.risk_bridge_enabled() then raise exception 'Bridge enabled by default';end if;
 rejected:=false;begin perform bridge_fixture_1211.risk_bridge_issue(desk,'cash');exception when others then rejected:=true;end;if not rejected then raise exception 'Disabled gate accepted pairing';end if;
 update bridge_fixture_1211.risk_bridge_control set enabled=true where singleton;
 if not bridge_fixture_1211.risk_bridge_enabled() then raise exception 'Gate activation test failed';end if;
 code:=bridge_fixture_1211.risk_bridge_issue(desk,'cash')->>'code';
 if length(code)<>64 then raise exception 'Invalid issued code';end if;
 x:=bridge_fixture_1211.risk_bridge_redeem(market,'IBKR 0DTE',code);
 if x->>'portfolioId'<>'cash' then raise exception 'Pairing failed';end if;
 if bridge_fixture_1211.risk_bridge_redeem(market,'IBKR 0DTE',code) is distinct from x then raise exception 'Pair replay failed';end if;
 rejected:=false;begin perform bridge_fixture_1211.risk_bridge_redeem(other,'IBKR 0DTE',code);exception when others then rejected:=true;end;if not rejected then raise exception 'Pairing stolen';end if;
 if bridge_fixture_1211.risk_bridge_context(other,'IBKR 0DTE',null) is not null then raise exception 'Foreign context exposed';end if;
 if (bridge_fixture_1211.risk_bridge_context(market,'IBKR 0DTE',null)->>'revision')::int<>10 then raise exception 'Context failed';end if;
 payload:=jsonb_build_object('identity',ident,'marketAccountKey','IBKR 0DTE','portfolioId','cash','ticker','SPXW','optionType','Put','strike',7050,'expiry',day,'date',day,'time','00:00:00','qty',1,'price',1.4,'stressPct',40,'lotto',false,'plannedLossPct',null,'plannedPremiumUsd',1.55,'underlyingAtEntry',null);
 receipt:=jsonb_build_object('identity',ident,'signature',payload::text,'portfolioId','cash','marketAccountKey','IBKR 0DTE','sourceRevision',10,'status','accepted','positionId',ident);
 p:=jsonb_build_object('id',ident,'externalId',ident,'accountId','cash','source','Market State 0DTE provisional','ideaId','0DTE-'||day||'-SPXW','ticker','SPXW','optionType','Put','strike',7050,'expiry',day,'stressPct',40,'plannedLossPct',null,'fixedReserveCad',null,'underlyingInvalidation','','targetLevels','','notes','','journalEntries','[]'::jsonb,'planHistory','[]'::jsonb,'fills',jsonb_build_array(jsonb_build_object('id',ident||':fill','date',day,'time','00:00:00','qty',1,'price',1.4,'fee',1,'fx',1.4,'feeEstimated',true,'underlyingAtEntry',null)),'exits','[]'::jsonb);
 s:=jsonb_build_object('date',day,'equityCad',3000,'riskPct',4,'perTradeRiskPct',2,'createdAt',now());
 if bridge_fixture_1211.risk_bridge_commit(market,'IBKR 0DTE','cash',1,9,receipt,p,s)->>'status'<>'retry' then raise exception 'Stale revision accepted';end if;
 if bridge_fixture_1211.risk_bridge_commit(market,'IBKR 0DTE','swing',1,10,receipt,p,s)->>'status'<>'retry' then raise exception 'Wrong portfolio accepted';end if;
 rejected:=false;begin perform bridge_fixture_1211.risk_bridge_commit(market,'IBKR 0DTE','cash',1,10,receipt,p||'{"notes":"overwrite"}'::jsonb,s);exception when others then rejected:=true;end;if not rejected then raise exception 'Arbitrary position accepted';end if;
 if bridge_fixture_1211.risk_bridge_commit(market,'IBKR 0DTE','cash',1,10,receipt,p,s)->>'status'<>'committed' then raise exception 'Commit failed';end if;
 if bridge_fixture_1211.risk_bridge_commit(market,'IBKR 0DTE','cash',1,10,receipt,p,s)->>'status'<>'retry' then raise exception 'Duplicate accepted';end if;
 select state into after_state from bridge_fixture_1211.desk_snapshots where user_id=desk;
 if jsonb_array_length(after_state->'positions')<>1 or after_state->'accounts'->1<>orig->'accounts'->1 or after_state->'archive'<>orig->'archive' or after_state->'adjustments'<>orig->'adjustments' then raise exception 'Ledger isolation failed';end if;
 if (select count(*) from bridge_fixture_1211.risk_bridge_receipts)<>1 then raise exception 'Duplicate receipt';end if;
 if bridge_fixture_1211.risk_bridge_context(market,'IBKR 0DTE','fixture-1')->'receipt' is distinct from receipt then raise exception 'Lost acknowledgement lookup failed';end if;
 
 -- Simulate the existing explicit Desk return in the fixture ledger only.
 update bridge_fixture_1211.desk_snapshots set state=jsonb_set(jsonb_set(state,'{archive}',jsonb_build_array(jsonb_build_object('id','return-1','kind','position','positionId',ident,'intradayUndo',true,'marketStateReturn',true,'record',state->'positions'->0,'date',clock_timestamp()))),'{positions}','[]'::jsonb),revision=12 where user_id=desk;
 if bridge_fixture_1211.risk_bridge_restore(market,'IBKR 0DTE','cash',1,11,ident,'return-1')->>'status'<>'retry' then raise exception 'Stale restore accepted';end if;
 if bridge_fixture_1211.risk_bridge_restore(market,'IBKR 0DTE','cash',1,12,ident,'return-1')->>'status'<>'committed' then raise exception 'Restore failed';end if;
 if bridge_fixture_1211.risk_bridge_restore(market,'IBKR 0DTE','cash',1,12,ident,'return-1')->>'status'<>'retry' then raise exception 'Restore replay failed';end if;
 select state into after_state from bridge_fixture_1211.desk_snapshots where user_id=desk;
 if jsonb_array_length(after_state->'positions')<>1 or after_state->'positions'->0->>'id'<>ident or after_state->'archive'->0->>'restoredAt' is null then raise exception 'Return restoration changed identity';end if;
 ident:='market-state:v1:'||market::text||':fixture-2';
 payload:=payload||jsonb_build_object('identity',ident);
 receipt:=jsonb_build_object('identity',ident,'signature',payload::text,'portfolioId','cash','marketAccountKey','IBKR 0DTE','sourceRevision',13,'status','review','reason','Possible duplicate');
 if bridge_fixture_1211.risk_bridge_commit(market,'IBKR 0DTE','cash',1,13,receipt,null,null)->>'status'<>'committed' then raise exception 'Review receipt failed';end if;
 if bridge_fixture_1211.risk_bridge_context(market,'IBKR 0DTE',null)->>'unresolvedReceipts'<>'1' then raise exception 'Pending exposure not reported';end if;
 if (select state from bridge_fixture_1211.desk_snapshots where user_id=desk) is distinct from after_state then raise exception 'Review changed ledger';end if;
 if not bridge_fixture_1211.risk_bridge_disable(desk,'cash') then raise exception 'Disable failed';end if;
 if bridge_fixture_1211.risk_bridge_context(market,'IBKR 0DTE',null) is not null then raise exception 'Disabled link still readable';end if;
 if bridge_fixture_1211.risk_bridge_commit(market,'IBKR 0DTE','cash',1,13,receipt,null,null)->>'status'<>'retry' then raise exception 'Disabled link accepted';end if;
 if has_function_privilege('anon','bridge_fixture_1211.risk_bridge_context(uuid,text,text)','EXECUTE') or has_function_privilege('authenticated','bridge_fixture_1211.risk_bridge_commit(uuid,text,text,bigint,bigint,jsonb,jsonb,jsonb)','EXECUTE') or not has_function_privilege('service_role','bridge_fixture_1211.risk_bridge_context(uuid,text,text)','EXECUTE') then raise exception 'RPC ACL failure';end if;
 if has_table_privilege('service_role','bridge_fixture_1211.risk_bridge_receipts','DELETE') then raise exception 'Receipt deletion privilege';end if;
end $test$;

rollback;
