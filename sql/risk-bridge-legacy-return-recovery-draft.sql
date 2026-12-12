-- v3.56: explicitly acknowledge a unique legacy undo without changing economics.
-- Service-only RPC. It accepts an exact receipt/ledger revision, never a
-- client-supplied snapshot or risk delta. All prior execution records survive.
create function public.risk_bridge_confirm_legacy_return(
 p_market_owner uuid,p_market_account_key text,p_portfolio_id text,
 p_mapping_version bigint,p_expected_revision bigint,p_identity text,
 p_position_id text,p_entry_revision_id text,p_signature text,p_legacy_return_id text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 l app_private.risk_bridge_links%rowtype;
 d public.desk_snapshots%rowtype;
 r app_private.risk_bridge_receipts%rowtype;
 a jsonb; pos jsonb; f jsonb; sig jsonb; ar jsonb; n jsonb;
 rid text; stamp text; idx int;
begin
 if not exists(select 1 from app_private.risk_bridge_control where singleton and enabled for share) then return jsonb_build_object('status','retry');end if;
 if p_market_owner is null or p_expected_revision is null or p_expected_revision<0 or p_mapping_version is null
 or p_identity is null or p_identity !~ ('^market-state:v1:'||p_market_owner::text||':[A-Za-z0-9_-]{1,120}$')
 or p_position_id is null or not (p_position_id=p_identity or starts_with(p_position_id,p_identity||':rev:'))
 or p_legacy_return_id is null or length(p_legacy_return_id) not between 1 and 160 or p_signature is null or length(p_signature)>32000 then raise exception 'Invalid return scope';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_identity,0));
 select * into l from app_private.risk_bridge_links where market_owner=p_market_owner and market_account_key=p_market_account_key for update;
 if not found or not l.enabled or l.portfolio_id is distinct from p_portfolio_id or l.version is distinct from p_mapping_version then return jsonb_build_object('status','retry');end if;
 select * into r from app_private.risk_bridge_receipts where identity=p_identity and market_owner=l.market_owner and market_account_key=l.market_account_key and desk_owner=l.desk_owner and portfolio_id=l.portfolio_id for update;
 if not found or r.receipt->>'status' is distinct from 'accepted' or r.receipt->>'positionId' is distinct from p_position_id or r.receipt->>'entryRevisionId' is distinct from p_entry_revision_id or r.receipt->>'signature' is distinct from p_signature then raise exception 'Stale execution receipt';end if;
 select * into d from public.desk_snapshots where user_id=l.desk_owner for update;
 if not found then return jsonb_build_object('status','retry');end if;
 rid:=p_legacy_return_id;
 if d.revision is distinct from p_expected_revision then return jsonb_build_object('status','retry');end if;
 if exists(select 1 from app_private.risk_bridge_imports i where i.market_owner=l.market_owner and i.market_account_key=l.market_account_key and i.desk_owner=l.desk_owner and i.portfolio_id=l.portfolio_id and i.verified_at is null)
 or exists(select 1 from app_private.risk_bridge_receipts rr where rr.market_owner=l.market_owner and rr.market_account_key=l.market_account_key and rr.receipt->>'status'='review') then raise exception 'Unresolved broker or entry review';end if;
 if (public.risk_bridge_context(p_market_owner,p_market_account_key)->>'unresolvedReceipts')::int is distinct from 1 then raise exception 'Other unresolved receipts require reconciliation';end if;
 if (select count(*) from jsonb_array_elements(d.state->'accounts') x where x->>'id'=l.portfolio_id and x->>'portfolioType'='0dte')<>1 then raise exception 'Linked portfolio unavailable';end if;
 select value into a from jsonb_array_elements(d.state->'accounts') where value->>'id'=l.portfolio_id;
 if exists(select 1 from jsonb_array_elements(d.state->'positions') p where p->>'id'=p_identity or starts_with(p->>'id',p_identity||':rev:') or p->>'externalId'=p_identity or starts_with(p->>'externalId',p_identity||':rev:')) then raise exception 'Active lineage requires reconciliation';end if;
 if (select count(*) from jsonb_array_elements(d.state->'archive') x where x->>'kind'='position' and x->>'positionId'=p_position_id and x->>'restoredAt' is null and x->>'redoDiscardedAt' is null)<>1 then raise exception 'Ambiguous legacy undo';end if;
 select value,(ordinality-1)::int into ar,idx from jsonb_array_elements(d.state->'archive') with ordinality where value->>'id'=rid and value->>'kind'='position' and value->>'positionId'=p_position_id and value->>'intradayUndo'='true' and value->>'marketStateReturn' is null and value->>'restoredAt' is null and value->>'redoDiscardedAt' is null and value->>'marketStateSupersededBy' is null and value->>'mergedIntoPositionId' is null and value->>'reconciledIntoPositionId' is null;
 if ar is null or (select count(*) from jsonb_array_elements(d.state->'archive') x where x->>'id'=rid)<>1 then raise exception 'Current legacy undo unavailable';end if;
 pos:=ar->'record';
 if pos->>'id' is distinct from p_position_id then raise exception 'Archive identity mismatch';end if;
 sig:=p_signature::jsonb;f:=pos->'fills'->0;
 if pos->>'accountId' is distinct from l.portfolio_id or pos->>'externalId' is distinct from p_position_id or pos->>'source' is distinct from 'Market State 0DTE provisional'
 or jsonb_typeof(pos->'fills') is distinct from 'array' or jsonb_array_length(pos->'fills')<>1
 or jsonb_typeof(pos->'exits') is distinct from 'array' or jsonb_array_length(pos->'exits')<>0
 or f->>'broker' is not null or f->>'id' is distinct from p_position_id||':fill'
 or sig->>'identity' is distinct from p_identity or sig->>'portfolioId' is distinct from l.portfolio_id or sig->>'marketAccountKey' is distinct from l.market_account_key
 or pos->>'ticker' is distinct from sig->>'ticker' or pos->>'optionType' is distinct from sig->>'optionType'
 or (pos->>'strike')::numeric is distinct from (sig->>'strike')::numeric or pos->>'expiry' is distinct from sig->>'expiry'
 or f->>'date' is distinct from sig->>'date' or f->>'time' is distinct from sig->>'time'
 or (f->>'qty')::numeric is distinct from (sig->>'qty')::numeric or (f->>'price')::numeric is distinct from (sig->>'price')::numeric
 or (pos->>'stressPct')::numeric is distinct from (sig->>'stressPct')::numeric or (pos->>'plannedLossPct')::numeric is distinct from (sig->>'plannedLossPct')::numeric
 or pos->>'fixedReserveCad' is not null or coalesce((f->>'fx')::numeric,0)<=0 then raise exception 'Only the exact unverified provisional entry may be returned';end if;
 if exists(select 1 from jsonb_array_elements(d.state->'positions') p where p->>'id'<>p_position_id and (p->>'id'=p_identity or starts_with(p->>'id',p_identity||':rev:') or p->>'externalId'=p_identity or starts_with(p->>'externalId',p_identity||':rev:'))) then raise exception 'Conflicting active lineage';end if;
 if exists(select 1 from jsonb_array_elements(coalesce(d.state->'archive','[]'::jsonb)) x
 where (x->>'positionId'=p_identity or starts_with(x->>'positionId',p_identity||':rev:')) and
 ((x->>'kind'='transaction' and (x->'record'->>'side'='SELL' or x->'record'->'tx'->>'broker' is not null))
 or (x->>'kind'='position' and (x->'record'->>'accountId' is distinct from l.portfolio_id or jsonb_array_length(coalesce(x->'record'->'exits','[]'::jsonb))>0 or exists(select 1 from jsonb_array_elements(coalesce(x->'record'->'fills','[]'::jsonb)) t where t->>'broker' is not null)))
 or (x->>'positionId'=p_position_id and x->>'marketStateReturn'='true' and x->>'restoredAt' is null and x->>'redoDiscardedAt' is null)))
 then raise exception 'Prior execution or conflicting return evidence';end if;
 -- Ambiguous matching broker evidence (including an incorrect option right)
 -- takes precedence over a provisional return, across linked account aliases.
 if exists(
 select 1 from (
 select value as p from jsonb_array_elements(d.state->'positions')
 union all select value->'record' as p from jsonb_array_elements(coalesce(d.state->'archive','[]'::jsonb)) where value->>'kind'='position'
 ) q
 where q.p->>'id'<>p_position_id and (q.p->>'accountId'=l.portfolio_id or (coalesce(a->>'brokerAccountId','')<>'' and exists(select 1 from jsonb_array_elements(d.state->'accounts') aa where aa->>'id'=q.p->>'accountId' and aa->>'brokerAccountId'=a->>'brokerAccountId')))
 and (case when upper(q.p->>'ticker')='SPX' then 'SPXW' else upper(q.p->>'ticker') end)=(case when upper(pos->>'ticker')='SPX' then 'SPXW' else upper(pos->>'ticker') end)
 and q.p->>'expiry'=pos->>'expiry' and (q.p->>'strike')::numeric=(pos->>'strike')::numeric
 and exists(select 1 from jsonb_array_elements(coalesce(q.p->'fills','[]'::jsonb)||coalesce(q.p->'exits','[]'::jsonb)) t where t->>'broker' is not null)
 ) then raise exception 'Potential matching broker execution';end if;
 stamp:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 -- The archived execution, its original timestamp, positions, accounts, and
 -- receipt are retained byte-for-byte. Only acknowledgement metadata is added.
 n:=d.state||jsonb_build_object('archive',jsonb_set(d.state->'archive',array[idx::text],ar||jsonb_build_object('marketStateReturn',true,'marketStateReturnExpectedRevision',p_expected_revision,'returnConfirmedAt',stamp,'returnReason','Explicit confirmation of legacy erroneous provisional undo; original retained')),'revision',coalesce((d.state->>'revision')::bigint,0)+1,'lastSavedAt',stamp);
 if not app_private.desk_preserves_history(d.state,n) then raise exception 'History protection rejected return';end if;
 update public.desk_snapshots set state=n,revision=d.revision+1,updated_at=clock_timestamp() where user_id=d.user_id and revision=d.revision;
 if not found then raise exception 'Concurrent ledger update';end if;
 return jsonb_build_object('status','committed','returnId',rid,'ledgerRevision',d.revision+1);
end $$;
revoke all on function public.risk_bridge_confirm_legacy_return(uuid,text,text,bigint,bigint,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.risk_bridge_confirm_legacy_return(uuid,text,text,bigint,bigint,text,text,text,text,text) to service_role;

-- v3.55: extend the exact v3.54 snapshot history guard to protect active brokerage evidence.
-- Draft only; test in an isolated schema before applying to production.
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

  -- Broker executions are financial evidence, not merely archived journal
  -- history. Every verified active execution must still be active exactly
  -- once, with the same economics, side, contract and portfolio. A legitimate
  -- position merge can change the containing position ID, not the execution.
  if exists (
    with before_tx as (
      select p as position, e.side, e.tx
      from jsonb_array_elements(p_prior->'positions') p
      cross join lateral (
        select 'fills'::text as side, value as tx from jsonb_array_elements(coalesce(p->'fills','[]'::jsonb))
        union all
        select 'exits'::text, value from jsonb_array_elements(coalesce(p->'exits','[]'::jsonb))
      ) e where e.tx->>'broker' is not null
    ), after_tx as (
      select p as position, e.side, e.tx
      from jsonb_array_elements(p_next->'positions') p
      cross join lateral (
        select 'fills'::text as side, value as tx from jsonb_array_elements(coalesce(p->'fills','[]'::jsonb))
        union all
        select 'exits'::text, value from jsonb_array_elements(coalesce(p->'exits','[]'::jsonb))
      ) e
    )
    select 1 from before_tx b
    where (
      select count(*) from after_tx a
      where a.tx->>'id'=b.tx->>'id'
         or (nullif(b.tx->'broker'->>'sourceKey','') is not null and a.tx->'broker'->>'sourceKey'=b.tx->'broker'->>'sourceKey')
    )<>1 or not exists (
      select 1 from after_tx a
      where a.side=b.side
        and a.position->>'accountId'=b.position->>'accountId'
        and upper(a.position->>'ticker')=upper(b.position->>'ticker')
        and a.position->>'expiry'=b.position->>'expiry'
        and a.position->>'optionType'=b.position->>'optionType'
        and (a.position->>'strike')::numeric=(b.position->>'strike')::numeric
        and coalesce((a.position->>'multiplier')::numeric,100)=coalesce((b.position->>'multiplier')::numeric,100)
        and (a.tx - array['reason','tpLabel','underlyingAtExit','underlyingAtEntry','notes','annotationEditedAt']) =
            (b.tx - array['reason','tpLabel','underlyingAtExit','underlyingAtEntry','notes','annotationEditedAt'])
    )
  ) then return false; end if;
  -- Archived financial source evidence (including legitimate merge originals)
  -- and linked return records remain immutable even after restoration.
  if exists (
    select 1 from jsonb_array_elements(p_prior->'archive') old
    where (old->>'marketStateReturn'='true' or jsonb_path_exists(old->'record','$.**.broker ? (@ != null)'))
      and not exists (
        select 1 from jsonb_array_elements(new_archive) n
        where n->>'id'=old->>'id' and n->'record'=old->'record'
          and n->>'marketStateReturn' is not distinct from old->>'marketStateReturn'
          and n->>'marketStateReturnExpectedRevision' is not distinct from old->>'marketStateReturnExpectedRevision'
      )
  ) then return false; end if;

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
      -- Old browser clients must not remove a linked provisional entry via
      -- an unmarked intraday Undo. Its receipt would otherwise be stranded.
      if previous_position->>'source'='Market State 0DTE provisional'
        and exists(select 1 from jsonb_array_elements(new_archive) a where a->>'kind'='position' and a->>'positionId'=position_id and a->>'intradayUndo'='true' and a->>'restoredAt' is null and a->>'marketStateReturn' is distinct from 'true')
        and not exists(select 1 from jsonb_array_elements(new_archive) a where a->>'kind'='position' and a->>'positionId'=position_id and a->>'marketStateReturn'='true' and a->>'restoredAt' is null and a->'record'->'fills'=previous_position->'fills' and a->'record'->'exits'=previous_position->'exits')
      then return false; end if;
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
