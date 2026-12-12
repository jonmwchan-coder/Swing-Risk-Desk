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
