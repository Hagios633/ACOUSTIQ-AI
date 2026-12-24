-- Reversible assessment archiving and administrator-controlled deletion.
alter table public.assessments
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users(id) on delete set null;

create index if not exists assessments_org_archive_date_idx
  on public.assessments (organization_id, archived_at, assessed_at desc);

create or replace function public.acoustiq_manage_assessment(
  p_assessment_id uuid,
  p_action text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_org_id uuid;
  v_asset_id uuid;
  v_role text;
  v_baseline_assessment_id text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_action is null or p_action not in ('archive', 'restore', 'delete') then
    raise exception 'Unsupported assessment action' using errcode = '22023';
  end if;

  select organization_id, asset_id
    into v_org_id, v_asset_id
  from public.assessments
  where id = p_assessment_id;
  if not found then
    raise exception 'Assessment not found' using errcode = 'P0002';
  end if;

  select m.role into v_role
  from public.organization_memberships m
  join public.organizations o on o.id = m.organization_id
  where m.organization_id = v_org_id
    and m.user_id = auth.uid()
    and m.status = 'active'
    and o.status = 'active'
    and m.role = 'customer_admin'
  limit 1;

  if v_role is null then
    raise exception 'Only an organisation administrator can manage assessments' using errcode = '42501';
  end if;

  if p_action in ('archive', 'delete') then
    select a.metadata->>'monitoring_baseline_assessment_id'
      into v_baseline_assessment_id
    from public.assets a
    where a.id = v_asset_id and a.organization_id = v_org_id;

    if v_baseline_assessment_id = p_assessment_id::text then
      raise exception 'This assessment is the active equipment baseline. Establish a replacement baseline before archiving or deleting it.' using errcode = '23514';
    end if;
  end if;

  if p_action = 'archive' then
    update public.assessments
      set archived_at = now(), archived_by = auth.uid()
      where id = p_assessment_id and organization_id = v_org_id;
  elsif p_action = 'restore' then
    update public.assessments
      set archived_at = null, archived_by = null
      where id = p_assessment_id and organization_id = v_org_id;
  else
    delete from public.assessments
      where id = p_assessment_id and organization_id = v_org_id;
  end if;
end;
$function$;

revoke all on function public.acoustiq_manage_assessment(uuid, text) from public, anon;
grant execute on function public.acoustiq_manage_assessment(uuid, text) to authenticated;
