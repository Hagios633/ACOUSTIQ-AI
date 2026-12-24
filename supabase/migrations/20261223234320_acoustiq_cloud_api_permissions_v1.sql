-- Initial authenticated cloud-processing RPCs and private audio bucket policies.
-- The next migration corrects the JSONB key-column alias in the assessment RPC.

create or replace function public.acoustiq_can_access_audio_object(
  object_name text,
  write_access boolean default false
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_parts text[];
  v_org_id uuid;
  v_assessment_id uuid;
begin
  v_parts := string_to_array(object_name, '/');
  if coalesce(array_length(v_parts, 1), 0) <> 3
     or v_parts[1] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_parts[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_parts[3] = '' then
    return false;
  end if;
  v_org_id := v_parts[1]::uuid;
  v_assessment_id := v_parts[2]::uuid;

  return exists (
    select 1
    from public.assessments a
    join public.organizations o on o.id = a.organization_id
    join public.organization_memberships m on m.organization_id = a.organization_id
    where a.id = v_assessment_id
      and a.organization_id = v_org_id
      and o.status = 'active'
      and m.user_id = auth.uid()
      and m.status = 'active'
      and (
        (not write_access and m.role in ('customer_admin', 'staff', 'viewer'))
        or
        (write_access and m.role in ('customer_admin', 'staff')
          and (m.role = 'customer_admin' or a.recorded_by = auth.uid()))
      )
  );
end;
$function$;

create or replace function public.acoustiq_set_monitoring_baseline(
  p_asset_id uuid,
  p_baseline jsonb,
  p_assessment_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_org_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select a.organization_id into v_org_id
  from public.assets a
  join public.organizations o on o.id = a.organization_id
  where a.id = p_asset_id and o.status = 'active';

  if not found then
    raise exception 'Asset not found' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.organization_memberships m
    where m.organization_id = v_org_id and m.user_id = auth.uid()
      and m.status = 'active' and m.role in ('customer_admin','staff')
  ) then
    raise exception 'Baseline update not permitted' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.assessments a
    where a.id = p_assessment_id and a.organization_id = v_org_id
      and a.recorded_by = auth.uid()
  ) then
    raise exception 'Baseline assessment mismatch' using errcode = '42501';
  end if;

  update public.assets
  set metadata = jsonb_set(
    jsonb_set(coalesce(metadata, '{}'::jsonb), '{monitoring_baseline}', p_baseline, true),
    '{monitoring_baseline_assessment_id}', to_jsonb(p_assessment_id::text), true
  ),
  updated_at = now()
  where id = p_asset_id and organization_id = v_org_id;
end;
$function$;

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
    select 1 from jsonb_object_keys(p_values) as key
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

revoke all on function public.acoustiq_can_access_audio_object(text, boolean) from public, anon;
grant execute on function public.acoustiq_can_access_audio_object(text, boolean) to authenticated;
revoke all on function public.acoustiq_set_monitoring_baseline(uuid, jsonb, uuid) from public, anon;
grant execute on function public.acoustiq_set_monitoring_baseline(uuid, jsonb, uuid) to authenticated;
revoke all on function public.acoustiq_update_assessment(uuid, jsonb) from public, anon;
grant execute on function public.acoustiq_update_assessment(uuid, jsonb) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'acoustiq-audio',
  'acoustiq-audio',
  false,
  104857600,
  array['audio/wav','audio/x-wav','audio/mpeg','audio/mp4','audio/x-m4a','audio/aac','audio/flac','audio/ogg','audio/webm']
)
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists acoustiq_audio_insert on storage.objects;
create policy acoustiq_audio_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'acoustiq-audio'
    and public.acoustiq_can_access_audio_object(name, true)
  );

drop policy if exists acoustiq_audio_select on storage.objects;
create policy acoustiq_audio_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'acoustiq-audio'
    and public.acoustiq_can_access_audio_object(name, false)
  );

drop policy if exists acoustiq_audio_tenant_boundary on storage.objects;
create policy acoustiq_audio_tenant_boundary
  on storage.objects for all to authenticated
  using (
    bucket_id <> 'acoustiq-audio'
    or public.acoustiq_can_access_audio_object(name, false)
  )
  with check (
    bucket_id <> 'acoustiq-audio'
    or public.acoustiq_can_access_audio_object(name, true)
  );
