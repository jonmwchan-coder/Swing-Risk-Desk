-- v3.55: atomic, explicitly confirmed provisional return.
-- Service-only RPC. It accepts an exact receipt/ledger revision, never a
-- client-supplied snapshot or risk delta. All prior execution records survive.
create function public.risk_bridge_return(
 p_market_owner uuid,p_market_account_key text,p_portfolio_id text,
 p_mapping_version bigint,p_expected_revision bigint,p_identity text,
 p_position_id text,p_entry_revision_id text,p_signature text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 l app_private.risk_bridge_links%rowtype;
 d public.desk_snapshots%rowtype;
 r app_private.risk_bridge_receipts%rowtype;
 a jsonb; pos jsonb; f jsonb; sig jsonb; ar jsonb; n jsonb;
 rid text; stamp text;
begin
 if not exists(select 1 from app_private.risk_bridge_control where singleton and enabled for share) then return jsonb_build_object('status','retry');end if;
 if p_market_owner is null or p_expected_revision is null or p_expected_revision<0 or p_mapping_version is null
 or p_identity is null or p_identity !~ ('^market-state:v1:'||p_market_owner::text||':[A-Za-z0-9_-]{1,120}$')
 or p_position_id is null or not (p_position_id=p_identity or starts_with(p_position_id,p_identity||':rev:'))
 or p_signature is null or length(p_signature)>32000 then raise exception 'Invalid return scope';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_identity,0));
 select * into l from app_private.risk_bridge_links where market_owner=p_market_owner and market_account_key=p_market_account_key for update;
 if not found or not l.enabled or l.portfolio_id is distinct from p_portfolio_id or l.version is distinct from p_mapping_version then return jsonb_build_object('status','retry');end if;
 select * into r from app_private.risk_bridge_receipts where identity=p_identity and market_owner=l.market_owner and market_account_key=l.market_account_key and desk_owner=l.desk_owner and portfolio_id=l.portfolio_id for update;
 if not found or r.receipt->>'status' is distinct from 'accepted' or r.receipt->>'positionId' is distinct from p_position_id or r.receipt->>'entryRevisionId' is distinct from p_entry_revision_id or r.receipt->>'signature' is distinct from p_signature then raise exception 'Stale execution receipt';end if;
 select * into d from public.desk_snapshots where user_id=l.desk_owner for update;
 if not found then return jsonb_build_object('status','retry');end if;
 rid:='market-return-'||md5(p_identity||':'||p_expected_revision::text);
 -- Replays of this exact return are valid only while the tombstone is current.
 select value into ar from jsonb_array_elements(coalesce(d.state->'archive','[]'::jsonb)) where value->>'id'=rid and value->>'positionId'=p_position_id and value->>'marketStateReturn'='true' and value->>'restoredAt' is null and value->>'redoDiscardedAt' is null;
 if ar is not null and not exists(select 1 from jsonb_array_elements(d.state->'positions') p where p->>'id'=p_position_id) then
  return jsonb_build_object('status','replayed','returnId',rid,'ledgerRevision',d.revision);
 end if;
 if d.revision is distinct from p_expected_revision then return jsonb_build_object('status','retry');end if;
 if exists(select 1 from app_private.risk_bridge_imports i where i.market_owner=l.market_owner and i.market_account_key=l.market_account_key and i.desk_owner=l.desk_owner and i.portfolio_id=l.portfolio_id and i.verified_at is null)
 or exists(select 1 from app_private.risk_bridge_receipts rr where rr.market_owner=l.market_owner and rr.market_account_key=l.market_account_key and rr.receipt->>'status'='review') then raise exception 'Unresolved broker or entry review';end if;
 if (select count(*) from jsonb_array_elements(d.state->'accounts') x where x->>'id'=l.portfolio_id and x->>'portfolioType'='0dte')<>1 then raise exception 'Linked portfolio unavailable';end if;
 select value into a from jsonb_array_elements(d.state->'accounts') where value->>'id'=l.portfolio_id;
 if (select count(*) from jsonb_array_elements(d.state->'positions') p where p->>'id'=p_position_id)<>1 then raise exception 'Current position unavailable';end if;
 select value into pos from jsonb_array_elements(d.state->'positions') where value->>'id'=p_position_id;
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
 if exists(select 1 from jsonb_array_elements(coalesce(d.state->'archive','[]'::jsonb)) x where x->>'id'=rid) then raise exception 'Obsolete return identity';end if;
 stamp:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 ar:=jsonb_build_object('id',rid,'kind','position','positionId',p_position_id,'intradayUndo',true,'marketStateReturn',true,'marketStateReturnExpectedRevision',p_expected_revision,'date',stamp,'label',pos->>'ticker'||' provisional entry returned','returnReason','Market State: user confirmed erroneous provisional entry; original retained','record',pos);
 n:=d.state||jsonb_build_object('positions',(select coalesce(jsonb_agg(value order by ordinality),'[]'::jsonb) from jsonb_array_elements(d.state->'positions') with ordinality where value->>'id'<>p_position_id),'archive',coalesce(d.state->'archive','[]'::jsonb)||jsonb_build_array(ar),'revision',coalesce((d.state->>'revision')::bigint,0)+1,'lastSavedAt',stamp);
 if not app_private.desk_preserves_history(d.state,n) then raise exception 'History protection rejected return';end if;
 update public.desk_snapshots set state=n,revision=d.revision+1,updated_at=clock_timestamp() where user_id=d.user_id and revision=d.revision;
 if not found then raise exception 'Concurrent ledger update';end if;
 return jsonb_build_object('status','committed','returnId',rid,'ledgerRevision',d.revision+1);
end $$;
revoke all on function public.risk_bridge_return(uuid,text,text,bigint,bigint,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.risk_bridge_return(uuid,text,text,bigint,bigint,text,text,text,text) to service_role;
