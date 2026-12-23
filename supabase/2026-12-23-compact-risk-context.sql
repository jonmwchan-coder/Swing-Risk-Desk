-- Incident: service-only, read-only projection. Existing authoritative mutation RPC stays unchanged.
begin;
create or replace function public.risk_bridge_risk_context(p_market_owner uuid,p_market_account_key text)
returns jsonb language sql stable security invoker set search_path to '' as $function$
 with src as (select public.risk_bridge_context(p_market_owner,p_market_account_key,null) as c),
 scoped as (select c,c->'state' as s,c->'link'->>'portfolioId' as portfolio from src)
 select case when c is null then null else
 (c - 'state') || jsonb_build_object('state',jsonb_build_object(
   'accounts',(select coalesce(jsonb_agg(a),'[]'::jsonb) from jsonb_array_elements(s->'accounts') a where a->>'id'=portfolio),
   'positions',(select coalesce(jsonb_agg(p - array['notes','journalEntries','planHistory','analysisHistory','thesis','targetLevels','underlyingInvalidation']),'[]'::jsonb) from jsonb_array_elements(s->'positions') p where p->>'accountId'=portfolio),
   'adjustments',(select coalesce(jsonb_agg(a),'[]'::jsonb) from jsonb_array_elements(coalesce(s->'adjustments','[]'::jsonb)) a where a->>'accountId'=portfolio),
   'archive',(select coalesce(jsonb_agg(jsonb_build_object('positionId',a->'positionId','marketStateSupersededBy',a->'marketStateSupersededBy')),'[]'::jsonb) from jsonb_array_elements(coalesce(s->'archive','[]'::jsonb)) a where a->'marketStateSupersededBy' is not null and a->'marketStateSupersededBy' <> 'null'::jsonb),
   'customClosed',coalesce(s->'customClosed','[]'::jsonb)
 )) end from scoped
$function$;
revoke all on function public.risk_bridge_risk_context(uuid,text) from public,anon,authenticated;
grant execute on function public.risk_bridge_risk_context(uuid,text) to service_role;
commit;
