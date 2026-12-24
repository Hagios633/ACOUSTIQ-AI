-- Restrict retention worker privileges to the service role only.
grant select, update on table public.assessments to service_role;
grant insert on table public.audit_logs to service_role;
grant select, insert, update, delete on table public.audio_retention_events to service_role;
