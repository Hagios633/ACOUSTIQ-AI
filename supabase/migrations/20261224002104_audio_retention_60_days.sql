-- ACOUSTIQ AI: 60-day raw audio retention.
-- Assessment results and evidence remain; only original audio objects are removed.
create extension if not exists pg_cron with schema pg_catalog;
create schema if not exists extensions;
create extension if not exists pg_net with schema extensions;

create table if not exists public.audio_retention_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  event_type text not null check (event_type in ('upcoming_deletion', 'audio_deleted')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (assessment_id, event_type)
);

alter table public.audio_retention_events enable row level security;
drop policy if exists audio_retention_events_customer_admin_read on public.audio_retention_events;
create policy audio_retention_events_customer_admin_read
  on public.audio_retention_events for select to authenticated
  using (public.has_org_role(organization_id, array['customer_admin']::text[]));

revoke all on public.audio_retention_events from anon, authenticated;
grant select on public.audio_retention_events to authenticated;
grant all on public.audio_retention_events to service_role;

-- A separate high-entropy secret is stored in Vault. The scheduled HTTP call
-- supplies it to the Edge Function, which verifies it through this RPC.
select vault.create_secret(
  encode(gen_random_bytes(32), 'hex'),
  'acoustiq_audio_retention_secret',
  'Authentication secret for the scheduled ACOUSTIQ AI 60-day audio retention job'
);

create or replace function public.acoustiq_verify_audio_retention_secret(p_secret text)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select decrypted_secret = p_secret
       from vault.decrypted_secrets
      where name = 'acoustiq_audio_retention_secret'
      limit 1),
    false
  );
$$;

revoke all on function public.acoustiq_verify_audio_retention_secret(text) from public, anon, authenticated;
grant execute on function public.acoustiq_verify_audio_retention_secret(text) to service_role;

-- Run daily at 02:15 UTC. The secret is read from Vault at execution time;
-- it is never embedded in the scheduled SQL text.
select cron.schedule(
  'acoustiq-audio-retention-daily',
  '15 2 * * *',
  $job$
    select net.http_post(
      url := 'https://susuqhoznhpgognynubp.supabase.co/functions/v1/audio-retention',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-retention-secret',
        (select decrypted_secret from vault.decrypted_secrets
          where name = 'acoustiq_audio_retention_secret' limit 1)
      ),
      body := '{}'::jsonb
    );
  $job$
);
