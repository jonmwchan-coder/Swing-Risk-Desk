-- Weighted fixed-window circuit breaker: 20 units/minute, 600/hour,
-- 1800/day per verified owner. A compact receipt context weighs four units.
-- This only restricts read projections; source validation and mutations remain authoritative.
begin;
alter table app_private.risk_bridge_read_budget
 add column if not exists hour_at timestamptz,
 add column if not exists hour_count integer not null default 0,
 add column if not exists day_at timestamptz,
 add column if not exists day_count integer not null default 0;
create or replace function public.risk_bridge_allow_read_weighted(p_owner uuid,p_cost int)
returns boolean language plpgsql security definer set search_path='' as $$
declare m integer; h integer; d integer; t timestamptz:=clock_timestamp();
begin
 if p_cost not in (1,4) or p_owner is null then return false; end if;
 insert into app_private.risk_bridge_read_budget as b(owner_id,window_at,request_count,hour_at,hour_count,day_at,day_count)
 values(p_owner,date_trunc('minute',t),p_cost,date_trunc('hour',t),p_cost,date_trunc('day',t),p_cost)
 on conflict(owner_id) do update set
 request_count=case when b.window_at=excluded.window_at then least(b.request_count+p_cost,24) else p_cost end,
 window_at=excluded.window_at,
 hour_count=case when b.hour_at=excluded.hour_at then least(b.hour_count+p_cost,604) else p_cost end,
 hour_at=excluded.hour_at,
 day_count=case when b.day_at=excluded.day_at then least(b.day_count+p_cost,1804) else p_cost end,
 day_at=excluded.day_at
 returning request_count,hour_count,day_count into m,h,d;
 return m<=20 and h<=600 and d<=1800;
end $$;
revoke all on function public.risk_bridge_allow_read_weighted(uuid,int) from public,anon,authenticated;
grant execute on function public.risk_bridge_allow_read_weighted(uuid,int) to service_role;
commit;
