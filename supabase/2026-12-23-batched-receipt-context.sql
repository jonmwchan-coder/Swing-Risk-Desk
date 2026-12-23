-- Read-only, service-only compact receipt context. Keep all financial/execution
-- evidence across portfolios (matching broker accounts can forbid an undo).
begin;
create or replace function public.risk_bridge_receipts_context(p_market_owner uuid,p_market_account_key text,p_record_ids text[])
returns jsonb language sql stable security invoker set search_path='' as $$
 with src as materialized (
   select public.risk_bridge_context(p_market_owner,p_market_account_key,null) c
   where cardinality(p_record_ids) between 1 and 40
 ), scoped as (
   select c,c->'state' s from src where c is not null
 )
 select (c - array['state','receipt','sourceReceipts','importReceipts']) ||
 jsonb_build_object('state',jsonb_build_object(
   'accounts',s->'accounts',
   'positions',(select coalesce(jsonb_agg(p - array['notes','journalEntries','planHistory','analysisHistory','thesis','targetLevels','underlyingInvalidation']),'[]'::jsonb) from jsonb_array_elements(s->'positions') p),
   'archive',(select coalesce(jsonb_agg(case when jsonb_typeof(a->'record')='object' then jsonb_set(a,'{record}',(a->'record') - array['notes','journalEntries','planHistory','analysisHistory','thesis','targetLevels','underlyingInvalidation']) else a end),'[]'::jsonb) from jsonb_array_elements(coalesce(s->'archive','[]'::jsonb)) a)
 ),'receipts',(select jsonb_agg(jsonb_build_object('recordId',id,'receipt',public.risk_bridge_context(p_market_owner,p_market_account_key,id)->'receipt') order by ord) from unnest(p_record_ids) with ordinality as t(id,ord)))
 from scoped
$$;
revoke all on function public.risk_bridge_receipts_context(uuid,text,text[]) from public,anon,authenticated;
grant execute on function public.risk_bridge_receipts_context(uuid,text,text[]) to service_role;
-- Durable per-authenticated-owner read circuit breaker, never applied to mutations.
create table if not exists app_private.risk_bridge_read_budget (
 owner_id uuid primary key, window_at timestamptz not null, request_count integer not null
);
alter table app_private.risk_bridge_read_budget enable row level security;
revoke all on app_private.risk_bridge_read_budget from public,anon,authenticated;
create or replace function public.risk_bridge_allow_read(p_owner uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 insert into app_private.risk_bridge_read_budget as b(owner_id,window_at,request_count)
 values(p_owner,date_trunc('minute',clock_timestamp()),1)
 on conflict(owner_id) do update set
 request_count=case when b.window_at=excluded.window_at then least(b.request_count+1,61) else 1 end,
 window_at=excluded.window_at
 returning request_count into n;
 return n<=60;
end $$;
revoke all on function public.risk_bridge_allow_read(uuid) from public,anon,authenticated;
grant execute on function public.risk_bridge_allow_read(uuid) to service_role;
commit;
