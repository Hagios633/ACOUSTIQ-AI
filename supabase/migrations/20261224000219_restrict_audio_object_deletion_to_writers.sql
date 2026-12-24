-- Viewers need read access but must never be able to delete tenant audio.
-- Staff may delete only their own assessment objects; customer admins may
-- delete within their organisation, as enforced by the helper function.
drop policy if exists acoustiq_audio_tenant_boundary on storage.objects;
drop policy if exists acoustiq_audio_delete_own_or_admin on storage.objects;

create policy acoustiq_audio_delete_own_or_admin
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'acoustiq-audio'
    and public.acoustiq_can_access_audio_object(name, true)
  );
