-- DRAFT: coordinated Market State V29.1 / Swing Desk v3.54.
-- Apply only after isolated SQL regression and fresh external backups.
-- No destructive migration. Every successful amendment retains both the
-- previous receipt and the original position in the archive.
create table app_private.risk_bridge_revision_history (
 identity text not null references app_private.risk_bridge_receipts(identity) on delete restrict,
 revision_id text not null check(revision_id ~ '^[A-Za-z0-9_-]{1,120}$'),
 previous_receipt jsonb not null,
 new_receipt jsonb not null,
 return_id text,
 created_at timestamptz not null default clock_timestamp(),
 primary key(identity,revision_id)
);
alter table app_private.risk_bridge_revision_history enable row level security;
revoke all on app_private.risk_bridge_revision_history from public,anon,authenticated,service_role;

create function public.risk_bridge_correct(
 p_market_owner uuid,p_market_account_key text,p_portfolio_id text,p_mapping_version bigint,
 p_expected_revision bigint,p_receipt jsonb,p_position jsonb,p_parent_revision_id text,
 p_base_position_id text,p_return_id text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 l app_private.risk_bridge_links%rowtype; d public.desk_snapshots%rowtype;
 r app_private.risk_bridge_receipts%rowtype;
 ident text:=p_receipt->>'identity'; rev text:=p_receipt->>'entryRevisionId'; newid text;
 old_sig jsonb; payload jsonb; a jsonb; old_pos jsonb; f jsonb; ar jsonb; idx int;
 expected_position jsonb; n jsonb; new_archive jsonb; new_positions jsonb;
 qty numeric; price numeric; stress numeric; fx numeric; fee numeric; fill_date date; fill_time time;
 stamp text:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
 if not exists(select 1 from app_private.risk_bridge_control where singleton and enabled for share) then return jsonb_build_object('status','retry');end if;
 if p_market_owner is null or p_expected_revision is null or p_mapping_version is null or ident is null or ident !~ ('^market-state:v1:'||p_market_owner::text||':[A-Za-z0-9_-]{1,120}$') or rev is null or rev !~ '^[A-Za-z0-9_-]{1,120}$' or p_receipt->>'status' is distinct from 'accepted' or pg_column_size(p_receipt)>32000 then raise exception 'Invalid correction identity';end if;
 newid:=ident||':rev:'||rev;
 if p_receipt->>'positionId' is distinct from newid or p_receipt->>'previousPositionId' is distinct from p_base_position_id or p_receipt->>'portfolioId' is distinct from p_portfolio_id or p_receipt->>'marketAccountKey' is distinct from p_market_account_key or (p_receipt->>'sourceRevision')::bigint is distinct from p_expected_revision then raise exception 'Correction scope mismatch';end if;
 perform pg_advisory_xact_lock(hashtextextended(ident,0));
 select * into l from app_private.risk_bridge_links where market_owner=p_market_owner and market_account_key=p_market_account_key for update;
 if not found or not l.enabled or l.portfolio_id is distinct from p_portfolio_id or l.version is distinct from p_mapping_version then return jsonb_build_object('status','retry');end if;
 select * into r from app_private.risk_bridge_receipts where identity=ident and market_owner=l.market_owner and market_account_key=l.market_account_key and desk_owner=l.desk_owner and portfolio_id=l.portfolio_id for update;
 if not found or r.receipt->>'status' is distinct from 'accepted' then raise exception 'Accepted provisional receipt required';end if;
 if r.receipt->>'entryRevisionId'=rev and r.receipt->>'signature'=p_receipt->>'signature' then return jsonb_build_object('status','retry');end if;
 if r.receipt->>'entryRevisionId' is distinct from p_parent_revision_id or r.receipt->>'positionId' is distinct from p_base_position_id or p_base_position_id is null or (p_base_position_id<>ident and not starts_with(p_base_position_id,ident||':rev:')) then raise exception 'Stale correction';end if;
 if exists(select 1 from app_private.risk_bridge_revision_history x where x.identity=ident and x.revision_id=rev) then raise exception 'Revision already used';end if;
 select * into d from public.desk_snapshots where user_id=l.desk_owner for update;
 if not found or d.revision is distinct from p_expected_revision then return jsonb_build_object('status','retry');end if;
 select value into a from jsonb_array_elements(d.state->'accounts') where value->>'id'=l.portfolio_id and value->>'portfolioType'='0dte';
 if a is null then raise exception 'Portfolio unavailable';end if;
 old_sig:=(r.receipt->>'signature')::jsonb;payload:=(p_receipt->>'signature')::jsonb;
 if jsonb_typeof(payload) is distinct from 'object' or payload->>'identity' is distinct from ident or payload->>'portfolioId' is distinct from l.portfolio_id or payload->>'marketAccountKey' is distinct from l.market_account_key or payload=old_sig or payload->>'date' is distinct from old_sig->>'date' or payload->>'expiry' is distinct from old_sig->>'expiry' then raise exception 'Invalid correction signature or session';end if;
 if p_return_id is null then
  select value into old_pos from jsonb_array_elements(d.state->'positions') where value->>'id'=p_base_position_id;
  if old_pos is null or exists(select 1 from jsonb_array_elements(d.state->'archive') x where x->>'positionId'=p_base_position_id and x->>'marketStateReturn'='true' and x->>'restoredAt' is null and x->>'redoDiscardedAt' is null) then raise exception 'Active position changed';end if;
 else
  select value,(ordinality-1)::int into ar,idx from jsonb_array_elements(d.state->'archive') with ordinality where value->>'id'=p_return_id and value->>'positionId'=p_base_position_id and value->>'kind'='position' and value->>'marketStateReturn'='true' and value->>'intradayUndo'='true' and value->>'restoredAt' is null and value->>'redoDiscardedAt' is null;
  if ar is null or exists(select 1 from jsonb_array_elements(d.state->'positions') x where x->>'id'=p_base_position_id) then raise exception 'Return no longer current';end if;
  old_pos:=ar->'record';
 end if;
 f:=old_pos->'fills'->0;
 if old_pos->>'id' is distinct from p_base_position_id or old_pos->>'accountId' is distinct from l.portfolio_id or old_pos->>'source' is distinct from 'Market State 0DTE provisional' or jsonb_array_length(old_pos->'fills')<>1 or jsonb_array_length(old_pos->'exits')<>0 or (f ? 'broker' and f->'broker'<>'null'::jsonb) or old_pos->>'ticker' is distinct from old_sig->>'ticker' or old_pos->>'optionType' is distinct from old_sig->>'optionType' or (old_pos->>'strike')::numeric is distinct from (old_sig->>'strike')::numeric or old_pos->>'expiry' is distinct from old_sig->>'expiry' or f->>'date' is distinct from old_sig->>'date' or f->>'time' is distinct from old_sig->>'time' or (f->>'qty')::numeric is distinct from (old_sig->>'qty')::numeric or (f->>'price')::numeric is distinct from (old_sig->>'price')::numeric or (old_pos->>'stressPct')::numeric is distinct from (old_sig->>'stressPct')::numeric or (old_pos->>'plannedLossPct')::numeric is distinct from (old_sig->>'plannedLossPct')::numeric or old_pos->>'fixedReserveCad' is not null then raise exception 'Original provisional execution changed or has real fills';end if;
 if exists(select 1 from jsonb_array_elements(d.state->'archive') x
  where (x->>'positionId'=ident or starts_with(x->>'positionId',ident||':rev:')) and
   ((x->>'kind'='transaction' and (x->'record'->>'side'='SELL' or x->'record'->'tx'->>'broker' is not null))
    or (x->>'kind'='position' and (x->'record'->>'source' is distinct from 'Market State 0DTE provisional' or jsonb_array_length(coalesce(x->'record'->'exits','[]'::jsonb))<>0 or jsonb_array_length(coalesce(x->'record'->'fills','[]'::jsonb))<>1 or x->'record'->'fills'->0->>'broker' is not null))))
  then raise exception 'Historical executions require reconciliation';end if;
 if exists(select 1 from jsonb_array_elements(d.state->'positions') p where p->>'id'<>p_base_position_id and (p->>'id'=ident or starts_with(p->>'id',ident||':rev:'))) then raise exception 'Multiple active linked versions';end if;
 if exists(select 1 from jsonb_array_elements(d.state->'archive') x where x->>'positionId'=newid or x->'record'->>'id'=newid) then raise exception 'Correction already in history';end if;
 if jsonb_typeof(payload->'qty') is distinct from 'number' or jsonb_typeof(payload->'price') is distinct from 'number' or jsonb_typeof(payload->'strike') is distinct from 'number' or jsonb_typeof(payload->'stressPct') is distinct from 'number' or jsonb_typeof(payload->'lotto') is distinct from 'boolean' then raise exception 'Invalid execution values';end if;
 qty:=(payload->>'qty')::numeric;price:=(payload->>'price')::numeric;stress:=(payload->>'stressPct')::numeric;fx:=(f->>'fx')::numeric;
 if coalesce(payload->>'ticker','') !~ '^[A-Z][A-Z0-9.-]{0,11}$' or coalesce(payload->>'optionType','') not in ('Call','Put') or (payload->>'strike')::numeric not between .001 and 99999.999 or mod((payload->>'strike')::numeric*1000,1)<>0 or qty not between 1 and 99999 or trunc(qty)<>qty or price not between .0001 and 100000 or stress not between 0 and 100 or fx is null or fx<=0 or fx>100 or ((payload->>'lotto')::boolean and stress<>100) then raise exception 'Invalid corrected execution values';end if;
 if coalesce(payload->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or payload->>'expiry' is distinct from payload->>'date' or coalesce(payload->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$' then raise exception 'Invalid corrected session';end if;
 fill_date:=(payload->>'date')::date;fill_time:=(payload->>'time')::time;
 if fill_date+fill_time>clock_timestamp() at time zone 'America/Toronto' then raise exception 'Execution cannot be in the future';end if;
 if payload->>'plannedLossPct' is not null and (payload->>'plannedLossPct')::numeric not between 0 and 100 then raise exception 'Invalid planned loss';end if;
 if payload->>'underlyingAtEntry' is not null and (payload->>'underlyingAtEntry')::numeric not between .0001 and 100000000 then raise exception 'Invalid underlying price';end if;
 if (select count(*) from jsonb_array_elements(coalesce(a->'intradaySessions','[]'::jsonb)) x where x->>'date'=payload->>'date')<>1 then raise exception 'Original fixed daily risk session required';end if;
 fee:=case when qty=(f->>'qty')::numeric then (f->>'fee')::numeric else round(qty*(case when coalesce(a->>'buyFeePerContractUsd','')='' then .77 when (a->>'buyFeePerContractUsd')::numeric between 0 and 1000 then (a->>'buyFeePerContractUsd')::numeric else .77 end),2) end;
 if fee is null or fee<0 then raise exception 'Invalid estimated fee';end if;
 expected_position:=jsonb_build_object('id',newid,'externalId',newid,'accountId',l.portfolio_id,'source','Market State 0DTE provisional','ideaId','0DTE-'||(payload->>'date')||'-'||(payload->>'ticker'),'ticker',payload->>'ticker','optionType',payload->>'optionType','strike',payload->'strike','expiry',payload->>'expiry','stressPct',stress,'plannedLossPct',payload->'plannedLossPct','fixedReserveCad',null,'underlyingInvalidation','','targetLevels','','notes','','journalEntries','[]'::jsonb,'planHistory','[]'::jsonb,'fills',jsonb_build_array(jsonb_build_object('id',newid||':fill','date',payload->>'date','time',payload->>'time','qty',qty,'price',price,'fee',fee,'fx',fx,'feeEstimated',true,'underlyingAtEntry',payload->'underlyingAtEntry')),'exits','[]'::jsonb);
 if p_position is distinct from expected_position then raise exception 'Only validated replacement position permitted';end if;
 -- Unrelated open or matching provisional/verified executions remain protected.
 if exists(select 1 from (
   select p as pos,true as active from jsonb_array_elements(d.state->'positions') p where p->>'id'<>p_base_position_id
   union all select x->'record',false from jsonb_array_elements(d.state->'archive') x where x->>'kind'='position' and not (x->>'positionId'=ident or starts_with(x->>'positionId',ident||':rev:'))
 ) z cross join lateral jsonb_array_elements(z.pos->'fills') t
 where (z.pos->>'accountId'=l.portfolio_id or (coalesce(a->>'brokerAccountId','')<>'' and exists(select 1 from jsonb_array_elements(d.state->'accounts') aa where aa->>'id'=z.pos->>'accountId' and aa->>'brokerAccountId'=a->>'brokerAccountId')))
 and (case when z.pos->>'ticker'='SPX' then 'SPXW' else z.pos->>'ticker' end)=(case when payload->>'ticker'='SPX' then 'SPXW' else payload->>'ticker' end)
 and z.pos->>'expiry'=payload->>'expiry' and (z.pos->>'strike')::numeric=(payload->>'strike')::numeric and t->>'date'=payload->>'date'
 and ((z.active and coalesce((select sum((j->>'qty')::numeric) from jsonb_array_elements(z.pos->'fills') j),0)>coalesce((select sum((j->>'qty')::numeric) from jsonb_array_elements(z.pos->'exits') j),0)) or ((t->>'qty')::numeric=qty and abs((t->>'price')::numeric-price)<=.0100001 and abs(extract(epoch from (t->>'time')::time-fill_time))<=180)))
 then raise exception 'Possible overlapping execution; reconcile instead';end if;
 new_archive:=d.state->'archive';
 if p_return_id is null then
  new_archive:=new_archive||jsonb_build_array(jsonb_build_object('id',ident||':superseded:'||rev,'kind','position','positionId',p_base_position_id,'date',stamp,'label','Market State provisional entry superseded','record',old_pos,'intradayUndo',true,'marketStateReturn',true,'redoDiscardedAt',stamp,'redoDiscardReason','Confirmed execution correction','marketStateSupersededBy',newid));
 else
  new_archive:=jsonb_set(new_archive,array[idx::text],ar||jsonb_build_object('redoDiscardedAt',stamp,'redoDiscardReason','Confirmed execution correction','marketStateSupersededBy',newid));
 end if;
 select coalesce(jsonb_agg(value order by ordinality),'[]'::jsonb) into new_positions from jsonb_array_elements(d.state->'positions') with ordinality where value->>'id'<>p_base_position_id;
 n:=d.state||jsonb_build_object('archive',new_archive,'positions',new_positions||jsonb_build_array(expected_position),'revision',coalesce((d.state->>'revision')::bigint,0)+1,'lastSavedAt',clock_timestamp());
 if pg_column_size(n)>15000000 or not app_private.desk_preserves_history(d.state,n) then raise exception 'History protection rejected correction';end if;
 insert into app_private.risk_bridge_revision_history(identity,revision_id,previous_receipt,new_receipt,return_id) values(ident,rev,r.receipt,p_receipt,p_return_id);
 update app_private.risk_bridge_receipts set receipt=p_receipt where identity=ident and receipt=r.receipt;
 if not found then raise exception 'Concurrent receipt change';end if;
 update public.desk_snapshots set state=n,revision=d.revision+1,updated_at=clock_timestamp() where user_id=d.user_id and revision=d.revision;
 if not found then raise exception 'Concurrent ledger change';end if;
 return jsonb_build_object('status','committed','receipt',p_receipt);
end $$;
revoke all on function public.risk_bridge_correct(uuid,text,text,bigint,bigint,jsonb,jsonb,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.risk_bridge_correct(uuid,text,text,bigint,bigint,jsonb,jsonb,text,text,text) to service_role;

-- Restore the current accepted revision, never an older position in its lineage.
create or replace function public.risk_bridge_restore(p_market_owner uuid,p_market_account_key text,p_portfolio_id text,p_mapping_version bigint,p_expected_revision bigint,p_identity text,p_return_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l app_private.risk_bridge_links%rowtype; d public.desk_snapshots%rowtype; r app_private.risk_bridge_receipts%rowtype; a jsonb; ar jsonb; pos jsonb; idx int; n jsonb; f jsonb; pos_id text;
begin
 if not exists(select 1 from app_private.risk_bridge_control where singleton and enabled for share) then return jsonb_build_object('status','retry'); end if;
 perform pg_advisory_xact_lock(hashtextextended(p_identity,0));
 select * into l from app_private.risk_bridge_links where market_owner=p_market_owner and market_account_key=p_market_account_key for update;
 if not found or not l.enabled or l.portfolio_id is distinct from p_portfolio_id or l.version is distinct from p_mapping_version then return jsonb_build_object('status','retry');end if;
 select * into r from app_private.risk_bridge_receipts where identity=p_identity and market_owner=l.market_owner and market_account_key=l.market_account_key and desk_owner=l.desk_owner and portfolio_id=l.portfolio_id;
 if not found or r.receipt->>'status' is distinct from 'accepted' then raise exception 'Current accepted identity required';end if;
 pos_id:=r.receipt->>'positionId';
 if pos_id is null or (pos_id<>p_identity and not starts_with(pos_id,p_identity||':rev:')) then raise exception 'Current linked position identity required';end if;
 select * into d from public.desk_snapshots where user_id=l.desk_owner for update;
 if not found or d.revision is distinct from p_expected_revision then return jsonb_build_object('status','retry');end if;
 select value into a from jsonb_array_elements(d.state->'accounts') where value->>'id'=l.portfolio_id and value->>'portfolioType'='0dte';
 if a is null then raise exception 'Portfolio unavailable';end if;
 if exists(select 1 from jsonb_array_elements(d.state->'positions') x where x->>'id'=pos_id or x->>'externalId'=pos_id) then return jsonb_build_object('status','retry');end if;
 select value,(ordinality-1)::int into ar,idx from jsonb_array_elements(coalesce(d.state->'archive','[]'::jsonb)) with ordinality where value->>'id'=p_return_id and value->>'positionId'=pos_id and value->>'kind'='position' and value->>'marketStateReturn'='true' and value->>'intradayUndo'='true' and value->>'restoredAt' is null and value->>'redoDiscardedAt' is null;
 if ar is null then raise exception 'Return identity no longer current';end if;
 pos:=ar->'record'; f:=pos->'fills'->0;
 if pos->>'id' is distinct from pos_id or pos->>'accountId' is distinct from l.portfolio_id or jsonb_array_length(pos->'fills')<>1 or jsonb_array_length(pos->'exits')<>0 or f->'broker'->>'sourceKey' is not null then raise exception 'Only the unchanged provisional entry may be restored';end if;
 if exists(select 1 from jsonb_array_elements(d.state->'archive') x where x->>'positionId'=pos_id and ((x->>'kind'='transaction' and x->'record'->>'side'='SELL') or (x->>'kind'='position' and jsonb_array_length(coalesce(x->'record'->'exits','[]'::jsonb))>0))) then raise exception 'Prior exit history must be reconciled';end if;
 -- Conservative overlap rule: another matching contract/strike (including
 -- a possible wrong option right) on that day is a review, never a duplicate.
 if exists(select 1 from jsonb_array_elements(d.state->'positions') p cross join lateral jsonb_array_elements(p->'fills') t
 where (p->>'accountId'=l.portfolio_id or (coalesce(a->>'brokerAccountId','')<>'' and exists(select 1 from jsonb_array_elements(d.state->'accounts') aa where aa->>'id'=p->>'accountId' and aa->>'brokerAccountId'=a->>'brokerAccountId')))
 and (case when p->>'ticker'='SPX' then 'SPXW' else p->>'ticker' end)=(case when pos->>'ticker'='SPX' then 'SPXW' else pos->>'ticker' end)
 and p->>'expiry'=pos->>'expiry' and (p->>'strike')::numeric=(pos->>'strike')::numeric and (t->>'date'=f->>'date' or t->>'id'=f->>'id')) then raise exception 'Possible overlapping execution; review instead of restoring';end if;
 n:=jsonb_set(d.state,array['archive',idx::text,'restoredAt'],to_jsonb(clock_timestamp()),true);
 n:=n||jsonb_build_object('positions',(n->'positions')||jsonb_build_array(pos),'revision',coalesce((d.state->>'revision')::bigint,0)+1,'lastSavedAt',clock_timestamp());
 if not app_private.desk_preserves_history(d.state,n) then raise exception 'History protection rejected restore';end if;
 update public.desk_snapshots set state=n,revision=d.revision+1,updated_at=clock_timestamp() where user_id=d.user_id and revision=d.revision;
 if not found then raise exception 'Concurrent ledger update';end if;
 return jsonb_build_object('status','committed');
end $$;
revoke all on function public.risk_bridge_restore(uuid,text,text,bigint,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function public.risk_bridge_restore(uuid,text,text,bigint,bigint,text,text) to service_role;

-- Pending-source accounting compares revision identity as well as economics.
create or replace function public.risk_bridge_context(p_market_owner uuid,p_market_account_key text,p_record_id text default null) returns jsonb
language sql security definer set search_path='' stable as $$
 select jsonb_build_object(
 'link',jsonb_build_object('marketOwnerId',l.market_owner,'marketAccountKey',l.market_account_key,'deskOwnerId',l.desk_owner,'portfolioId',l.portfolio_id,'enabled',l.enabled),
 'mappingVersion',l.version,'state',d.state,'revision',d.revision,
 'receipt',(select r.receipt from app_private.risk_bridge_receipts r where r.identity='market-state:v1:'||p_market_owner::text||':'||p_record_id and r.market_account_key=l.market_account_key and r.desk_owner=l.desk_owner and r.portfolio_id=l.portfolio_id),
 'sourceReceipts',(select coalesce(jsonb_agg(jsonb_build_object('identity',r.identity,'signature',r.receipt->>'signature','entryRevisionId',r.receipt->>'entryRevisionId')),'[]'::jsonb) from app_private.risk_bridge_receipts r where r.market_owner=l.market_owner and r.market_account_key=l.market_account_key and r.portfolio_id=l.portfolio_id and r.desk_owner=l.desk_owner),
 'importReceipts',(select coalesce(jsonb_agg(i.import_id),'[]'::jsonb) from app_private.risk_bridge_imports i where i.market_owner=l.market_owner and i.market_account_key=l.market_account_key and i.desk_owner=l.desk_owner and i.portfolio_id=l.portfolio_id),
 'unresolvedReceipts',((select count(*) from app_private.risk_bridge_imports i where i.market_owner=l.market_owner and i.market_account_key=l.market_account_key and i.verified_at is null)+(select count(*) from app_private.risk_bridge_receipts r where r.market_owner=l.market_owner and r.market_account_key=l.market_account_key and (r.receipt->>'status'='review' or (r.receipt->>'status'='accepted' and not exists(select 1 from jsonb_array_elements(d.state->'positions') p where p->>'id'=r.receipt->>'positionId' and p->>'accountId'=l.portfolio_id) and not exists(select 1 from jsonb_array_elements(coalesce(d.state->'archive','[]'::jsonb)) ar where ar->>'positionId'=r.receipt->>'positionId' and ar->>'marketStateReturn'='true' and ar->>'restoredAt' is null and ar->>'redoDiscardedAt' is null))))))
 from app_private.risk_bridge_links l join public.desk_snapshots d on d.user_id=l.desk_owner
 where l.market_owner=p_market_owner and l.market_account_key=p_market_account_key and l.enabled and public.risk_bridge_enabled()
$$;

-- Protect supersession markers during ordinary snapshot saves.
CREATE OR REPLACE FUNCTION app_private.desk_preserves_history(p_prior jsonb, p_next jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  previous_position jsonb;
  replacement_position jsonb;
  previous_event jsonb;
  previous_adjustment jsonb;
  previous_archive jsonb;
  new_archive jsonb;
  record_type text;
  archive_kind text;
  old_id text;
  position_id text;
  allowed boolean;
begin
  if p_prior is null or p_next is null then return false; end if;
  if jsonb_typeof(p_prior->'positions')<>'array' or jsonb_typeof(p_next->'positions')<>'array' then return false; end if;
  if jsonb_typeof(p_prior->'archive') not in ('array') or jsonb_typeof(p_next->'archive') not in ('array') then return false; end if;
  if jsonb_typeof(p_prior->'adjustments')<>'array' or jsonb_typeof(p_next->'adjustments')<>'array' then return false; end if;
  new_archive := coalesce(p_next->'archive','[]'::jsonb);
  for previous_position in select value from jsonb_array_elements(p_prior->'positions') loop
    position_id := previous_position->>'id';
    select value into replacement_position from jsonb_array_elements(p_next->'positions') where value->>'id'=position_id limit 1;
    if replacement_position is null then
      select exists (
        select 1 from jsonb_array_elements(new_archive) as a
         where a->>'kind'='position' and a->'record'->>'id'=position_id
           and nullif(a->>'restoredAt','') is null
      ) into allowed;
      if not allowed then return false; end if;
    else
      foreach record_type in array array['fills','exits','journalEntries','planHistory'] loop
        if jsonb_typeof(previous_position->record_type)<>'array' or jsonb_typeof(replacement_position->record_type)<>'array' then return false; end if;
        for previous_event in select value from jsonb_array_elements(previous_position->record_type) loop
          old_id:=previous_event->>'id';
          if old_id is null then return false; end if;
          if not exists (
            select 1 from jsonb_array_elements(replacement_position->record_type) as nxt where nxt->>'id'=old_id
          ) then
            archive_kind:=case record_type when 'fills' then 'transaction' when 'exits' then 'transaction' when 'journalEntries' then 'journal-entry' else 'plan-revision' end;
            select exists (
              select 1 from jsonb_array_elements(new_archive) a
              where a->>'kind'=archive_kind and a->>'positionId'=position_id
                and nullif(a->>'restoredAt','') is null
                and (
                  (archive_kind='transaction' and a->'record'->'tx'->>'id'=old_id and a->'record'->>'side'=case record_type when 'fills' then 'BUY' else 'SELL' end)
                  or
                  (archive_kind<>'transaction' and a->'record'->>'id'=old_id)
                )
            ) into allowed;
            if not allowed then return false; end if;
          end if;
        end loop;
      end loop;
    end if;
  end loop;
  for previous_adjustment in select value from jsonb_array_elements(p_prior->'adjustments') loop
    old_id:=previous_adjustment->>'id';
    if old_id is null then return false; end if;
    if not exists(select 1 from jsonb_array_elements(p_next->'adjustments') a where a->>'id'=old_id) then
      select exists(select 1 from jsonb_array_elements(new_archive) a
        where a->>'kind'='adjustment' and a->'record'->>'id'=old_id and nullif(a->>'restoredAt','') is null) into allowed;
      if not allowed then return false; end if;
    end if;
  end loop;
  for previous_archive in select value from jsonb_array_elements(p_prior->'archive') loop
    old_id:=previous_archive->>'id';
    if old_id is null then return false; end if;
    if not exists(
      select 1 from jsonb_array_elements(new_archive) a
      where a->>'id'=old_id and
      (nullif(previous_archive->>'restoredAt','') is null or nullif(a->>'restoredAt','') is not null)
    ) then return false; end if;
  end loop;
  -- Superseded provisional versions are immutable archive records.
  for previous_archive in select value from jsonb_array_elements(p_prior->'archive') loop
    if previous_archive->>'marketStateSupersededBy' is not null and not exists(
      select 1 from jsonb_array_elements(new_archive) a
      where a->>'id'=previous_archive->>'id'
        and a->>'marketStateSupersededBy'=previous_archive->>'marketStateSupersededBy'
        and a->'record'=previous_archive->'record'
        and a->>'redoDiscardedAt' is not null
        and a->>'restoredAt' is null
    ) then return false;end if;
  end loop;
  if exists(
    select 1 from jsonb_array_elements(new_archive) ar
    join lateral jsonb_array_elements(p_next->'positions') p on p->>'id'=ar->>'positionId'
    where ar->>'marketStateSupersededBy' is not null
      and (ar->>'restoredAt' is not null or
       (jsonb_array_length(coalesce(p->'exits','[]'::jsonb))=0 and not exists(
        select 1 from jsonb_array_elements(coalesce(p->'fills','[]'::jsonb)) tx
        where tx->>'broker' is not null)))
  ) then return false;end if;
  return true;
end
$function$;
