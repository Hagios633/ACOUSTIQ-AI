-- Correct the set-returning-function column alias used for JSONB key validation.
create or replace function public.acoustiq_update_assessment(
  p_assessment_id uuid,
  p_values jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_org_id uuid;
  v_recorded_by uuid;
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'Invalid assessment update' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_values) as keys(key)
    where key not in (
      'audio_storage_path','audio_file_name','audio_content_type','audio_size_bytes',
      'duration_seconds','processing_status','processing_error','processing_started_at',
      'processing_completed_at','result','evidence'
    )
  ) then
    raise exception 'Unsupported assessment field' using errcode = '22023';
  end if;

  select organization_id, recorded_by into v_org_id, v_recorded_by
  from public.assessments where id = p_assessment_id;
  if not found then
    raise exception 'Assessment not found' using errcode = 'P0002';
  end if;

  select m.role into v_role
  from public.organization_memberships m
  join public.organizations o on o.id = m.organization_id
  where m.organization_id = v_org_id and m.user_id = auth.uid()
    and m.status = 'active' and o.status = 'active'
    and m.role in ('customer_admin','staff')
  limit 1;

  if v_role is null or (v_role <> 'customer_admin' and v_recorded_by <> auth.uid()) then
    raise exception 'Assessment update not permitted' using errcode = '42501';
  end if;

  if p_values ? 'processing_status'
     and p_values->>'processing_status' not in ('pending','uploaded','processing','completed','failed') then
    raise exception 'Invalid processing status' using errcode = '22023';
  end if;

  update public.assessments set
    audio_storage_path = case when p_values ? 'audio_storage_path' then p_values->>'audio_storage_path' else audio_storage_path end,
    audio_file_name = case when p_values ? 'audio_file_name' then p_values->>'audio_file_name' else audio_file_name end,
    audio_content_type = case when p_values ? 'audio_content_type' then p_values->>'audio_content_type' else audio_content_type end,
    audio_size_bytes = case when p_values ? 'audio_size_bytes' then (p_values->>'audio_size_bytes')::bigint else audio_size_bytes end,
    duration_seconds = case when p_values ? 'duration_seconds' then (p_values->>'duration_seconds')::numeric else duration_seconds end,
    processing_status = case when p_values ? 'processing_status' then p_values->>'processing_status' else processing_status end,
    processing_error = case when p_values ? 'processing_error' then p_values->>'processing_error' else processing_error end,
    processing_started_at = case when p_values ? 'processing_started_at' then (p_values->>'processing_started_at')::timestamptz else processing_started_at end,
    processing_completed_at = case when p_values ? 'processing_completed_at' then (p_values->>'processing_completed_at')::timestamptz else processing_completed_at end,
    result = case when p_values ? 'result' then p_values->'result' else result end,
    evidence = case when p_values ? 'evidence' then p_values->'evidence' else evidence end
  where id = p_assessment_id and organization_id = v_org_id;
end;
$function$;

revoke all on function public.acoustiq_update_assessment(uuid, jsonb) from public, anon;
grant execute on function public.acoustiq_update_assessment(uuid, jsonb) to authenticated;
