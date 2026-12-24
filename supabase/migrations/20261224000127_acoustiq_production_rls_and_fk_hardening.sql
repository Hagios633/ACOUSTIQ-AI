-- Cover foreign keys used by joins and deletes.
create index if not exists assessments_asset_org_fk_idx
  on public.assessments (asset_id, organization_id);
create index if not exists assessments_recorded_by_fk_idx
  on public.assessments (recorded_by);
create index if not exists assets_created_by_fk_idx
  on public.assets (created_by);
create index if not exists audit_logs_actor_id_fk_idx
  on public.audit_logs (actor_id);
create index if not exists organization_subscriptions_org_id_fk_idx
  on public.organization_subscriptions (organization_id);
create index if not exists organizations_created_by_fk_idx
  on public.organizations (created_by);
create index if not exists shared_dashboard_assets_updated_by_fk_idx
  on public.shared_dashboard_assets (updated_by);

-- Keep self-read and Platform Owner lookup in one initplan-friendly policy.
drop policy if exists owners_select_owner on public.platform_owners;
drop policy if exists platform_owners_select_self on public.platform_owners;
create policy platform_owners_select_owner_or_self
  on public.platform_owners for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_platform_owner()));

-- Preserve the same read permissions while separating Platform Owner writes.
drop policy if exists subscriptions_owner_all on public.organization_subscriptions;
create policy subscriptions_owner_insert
  on public.organization_subscriptions for insert to authenticated
  with check ((select public.is_platform_owner()));
create policy subscriptions_owner_update
  on public.organization_subscriptions for update to authenticated
  using ((select public.is_platform_owner()))
  with check ((select public.is_platform_owner()));
create policy subscriptions_owner_delete
  on public.organization_subscriptions for delete to authenticated
  using ((select public.is_platform_owner()));

drop policy if exists shared_assets_owner_all on public.shared_dashboard_assets;
create policy shared_assets_owner_insert
  on public.shared_dashboard_assets for insert to authenticated
  with check ((select public.is_platform_owner()));
create policy shared_assets_owner_update
  on public.shared_dashboard_assets for update to authenticated
  using ((select public.is_platform_owner()))
  with check ((select public.is_platform_owner()));
create policy shared_assets_owner_delete
  on public.shared_dashboard_assets for delete to authenticated
  using ((select public.is_platform_owner()));
