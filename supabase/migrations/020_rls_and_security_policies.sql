-- ============================================================================
-- Migration 020: RLS and Security Policies
--
-- Trust model:
--   * Migrations run as the database owner (e.g. 'cyberdeck' / postgres).
--   * The application connects as the non-owner role 'app_api' -> Row Level
--     Security is enforced for every query the app issues.
--   * The API sets transaction-local GUCs (app.user_id / app.tenant_id /
--     app.role / app.workstation_id) from a VERIFIED session or device auth
--     before touching data. The DB role is only reachable by the backend;
--     it is never shipped to browsers, agents or mobile apps.
--   * RLS is the tenant ISOLATION boundary. Role/permission checks (RBAC)
--     are enforced in the backend service layer on top of RLS.
--   * SECURITY DEFINER functions (app.*) perform privileged operations
--     (registration, device auth, callbacks) with internal validation.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Application database role
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_api') then
    create role app_api login;
  end if;
end $$;

grant usage on schema public to app_api;
grant usage on schema app to app_api;
grant select, insert, update, delete on all tables in schema public to app_api;
grant usage, select on all sequences in schema public to app_api;
grant execute on all functions in schema app to app_api;
grant execute on all functions in schema public to app_api;

-- auth material must never be reachable by the app role directly:
revoke all on auth_users from app_api;
revoke all on password_reset_tokens from app_api;
revoke all on platform_admins from app_api;

-- M-Pesa secrets: revoke table access, then re-grant only non-secret columns.
revoke all on payment_provider_configs from app_api;
grant select (tenant_id, provider, environment, callback_url, account_reference,
              is_active, configured_at, configured_by, updated_at)
  on payment_provider_configs to app_api;
grant update (callback_url, account_reference, environment, is_active, configured_by)
  on payment_provider_configs to app_api;

-- Device credentials: only non-secret columns are visible/updatable by app_api.
revoke all on workstation_devices from app_api;
grant select (id, tenant_id, workstation_id, device_public_id, status, agent_os,
              agent_version, hostname, ip_address, registered_at, last_seen_at,
              revoked_at, revoked_by, secret_rotated_at, command_seq)
  on workstation_devices to app_api;
grant update (status, revoked_at, revoked_by, agent_version, agent_os, hostname,
              ip_address, last_seen_at, secret_rotated_at)
  on workstation_devices to app_api;

-- ----------------------------------------------------------------------------
-- Helper predicates
-- ----------------------------------------------------------------------------
create or replace function app.is_tenant_owner()
returns boolean
language sql stable parallel safe
set search_path = public, app
as $$
  select exists (
    select 1 from tenant_memberships m
     where m.tenant_id = app.current_tenant_id()
       and m.user_id = app.current_user_id()
       and m.role = 'owner'
       and m.status = 'active'
  );
$$;

create or replace function app.is_tenant_member()
returns boolean
language sql stable parallel safe
set search_path = public, app
as $$
  select exists (
    select 1 from tenant_memberships m
     where m.tenant_id = app.current_tenant_id()
       and m.user_id = app.current_user_id()
       and m.status = 'active'
  );
$$;

-- ----------------------------------------------------------------------------
-- Enable RLS everywhere (idempotent)
-- ----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'platform_settings','tenants','tenant_memberships','auth_users','profiles',
    'platform_admins','password_reset_tokens','business_profiles','business_settings',
    'workstations','workstation_maintenance_logs','workstation_devices',
    'device_registration_tokens','pricing_plans','pricing_rules','pricing_packages',
    'customer_session_requests','browsing_sessions','session_extensions','payments',
    'payment_attempts','refunds','receipts','payment_provider_configs',
    'mpesa_callback_events','workstation_heartbeats','workstation_commands',
    'workstation_events','security_events','notifications','staff_invitations',
    'audit_logs','schema_migrations'
  ] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Migration bookkeeping is owner-only (no policies => app_api denied).
revoke all on schema_migrations from app_api;

-- ----------------------------------------------------------------------------
-- Platform tables
-- ----------------------------------------------------------------------------
drop policy if exists platform_settings_read on platform_settings;
create policy platform_settings_read on platform_settings
  for select using (app.is_platform_admin() or key = 'platform');

drop policy if exists platform_settings_write on platform_settings;
create policy platform_settings_write on platform_settings
  for update using (app.is_platform_admin()) with check (app.is_platform_admin());

drop policy if exists platform_settings_insert on platform_settings;
create policy platform_settings_insert on platform_settings
  for insert with check (app.is_platform_admin());

-- tenants: members read their tenant; platform admin reads the directory.
drop policy if exists tenants_read on tenants;
create policy tenants_read on tenants
  for select using (
    id = app.current_tenant_id()
    or app.is_platform_admin()
    or exists (
      select 1 from tenant_memberships m
       where m.tenant_id = tenants.id
         and m.user_id = app.current_user_id()
         and m.status = 'active'
    )
  );

drop policy if exists tenants_update on tenants;
create policy tenants_update on tenants
  for update using (id = app.current_tenant_id() and app.is_tenant_owner())
  with check (id = app.current_tenant_id() and app.is_tenant_owner());
-- No INSERT/DELETE policies: tenants are created only via app.register_tenant
-- (SECURITY DEFINER) and are never deleted through the application.

-- memberships: self-read + tenant-scoped owner management
drop policy if exists memberships_read on tenant_memberships;
create policy memberships_read on tenant_memberships
  for select using (
    tenant_id = app.current_tenant_id()
    or user_id = app.current_user_id()
  );

drop policy if exists memberships_write on tenant_memberships;
create policy memberships_write on tenant_memberships
  for insert with check (
    tenant_id = app.current_tenant_id()
    and app.current_role_name() in ('owner','service')
  );

drop policy if exists memberships_update on tenant_memberships;
create policy memberships_update on tenant_memberships
  for update using (
    tenant_id = app.current_tenant_id()
    and (app.is_tenant_owner() or app.current_role_name() = 'service')
  )
  with check (tenant_id = app.current_tenant_id());

-- profiles: self service + platform admin read
drop policy if exists profiles_read on profiles;
create policy profiles_read on profiles
  for select using (id = app.current_user_id() or app.is_platform_admin());

drop policy if exists profiles_update on profiles;
create policy profiles_update on profiles
  for update using (id = app.current_user_id()) with check (id = app.current_user_id());

drop policy if exists profiles_insert on profiles;
create policy profiles_insert on profiles
  for insert with check (id = app.current_user_id() or app.current_role_name() = 'service');

-- auth_users / password_reset_tokens / platform_admins: no policies at all.
-- All access goes through SECURITY DEFINER functions in the app schema.

-- ----------------------------------------------------------------------------
-- Business tables
-- ----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'business_profiles','business_settings',
    'pricing_plans','pricing_rules','pricing_packages',
    'workstations','workstation_maintenance_logs',
    'customer_session_requests','session_extensions',
    'payment_attempts','refunds','receipts',
    'staff_invitations','notifications','workstation_events',
    'device_registration_tokens'
  ] loop
    execute format('drop policy if exists %I_tenant_isolation on %I', t, t);
    execute format(
      'create policy %I_tenant_isolation on %I for all
         using (tenant_id = app.current_tenant_id())
         with check (tenant_id = app.current_tenant_id())', t, t);
  end loop;
end $$;

-- Slight variations where roles matter:
drop policy if exists staff_invitations_owner_write on staff_invitations;
create policy staff_invitations_owner_write on staff_invitations
  for insert with check (tenant_id = app.current_tenant_id() and app.is_tenant_owner());
drop policy if exists staff_invitations_owner_update on staff_invitations;
create policy staff_invitations_owner_update on staff_invitations
  for update using (tenant_id = app.current_tenant_id() and (app.is_tenant_owner() or app.current_role_name() = 'service'))
  with check (tenant_id = app.current_tenant_id());

-- pricing: owners configure, members read
drop policy if exists pricing_rules_owner_write on pricing_rules;
create policy pricing_rules_owner_write on pricing_rules
  for update using (tenant_id = app.current_tenant_id() and app.is_tenant_owner())
  with check (tenant_id = app.current_tenant_id() and app.is_tenant_owner());
drop policy if exists pricing_rules_owner_insert on pricing_rules;
create policy pricing_rules_owner_insert on pricing_rules
  for insert with check (tenant_id = app.current_tenant_id() and (app.is_tenant_owner() or app.current_role_name() = 'service'));
drop policy if exists pricing_packages_owner_write on pricing_packages;
create policy pricing_packages_owner_write on pricing_packages
  for update using (tenant_id = app.current_tenant_id() and (app.is_tenant_owner() or app.current_role_name() = 'service'))
  with check (tenant_id = app.current_tenant_id() and (app.is_tenant_owner() or app.current_role_name() = 'service'));
drop policy if exists pricing_packages_owner_insert on pricing_packages;
create policy pricing_packages_owner_insert on pricing_packages
  for insert with check (tenant_id = app.current_tenant_id() and (app.is_tenant_owner() or app.current_role_name() = 'service'));
drop policy if exists pricing_packages_owner_delete on pricing_packages;
create policy pricing_packages_owner_delete on pricing_packages
  for delete using (tenant_id = app.current_tenant_id() and (app.is_tenant_owner() or app.current_role_name() = 'service'));

-- ----------------------------------------------------------------------------
-- Payments: tenant isolation; writes restricted to service/owner/attendant.
-- Platform super admins deliberately have NO policy here (support workflows
-- must go through an explicit, audited procedure).
-- ----------------------------------------------------------------------------
drop policy if exists payments_read on payments;
create policy payments_read on payments
  for select using (tenant_id = app.current_tenant_id());

drop policy if exists payments_insert on payments;
create policy payments_insert on payments
  for insert with check (
    tenant_id = app.current_tenant_id()
    and app.current_role_name() in ('owner','attendant','service')
  );

drop policy if exists payments_update on payments;
create policy payments_update on payments
  for update using (
    tenant_id = app.current_tenant_id()
    and app.current_role_name() in ('owner','attendant','service')
  )
  with check (tenant_id = app.current_tenant_id());

-- No DELETE policy: financial records are never deleted (refunds only).

-- ----------------------------------------------------------------------------
-- Browsing sessions
-- ----------------------------------------------------------------------------
drop policy if exists sessions_read on browsing_sessions;
create policy sessions_read on browsing_sessions
  for select using (
    tenant_id = app.current_tenant_id()
    or workstation_id = app.current_workstation_id()
  );

drop policy if exists sessions_write on browsing_sessions;
create policy sessions_write on browsing_sessions
  for insert with check (
    tenant_id = app.current_tenant_id()
    and app.current_role_name() in ('owner','attendant','service')
  );

drop policy if exists sessions_update on browsing_sessions;
create policy sessions_update on browsing_sessions
  for update using (
    tenant_id = app.current_tenant_id()
    and app.current_role_name() in ('owner','attendant','service')
  )
  with check (tenant_id = app.current_tenant_id());

-- ----------------------------------------------------------------------------
-- Workstation commands: device fetch/ack + tenant management
-- ----------------------------------------------------------------------------
drop policy if exists commands_read on workstation_commands;
create policy commands_read on workstation_commands
  for select using (
    workstation_id = app.current_workstation_id()
    or (tenant_id = app.current_tenant_id()
        and app.current_role_name() in ('owner','attendant','service'))
  );

drop policy if exists commands_insert on workstation_commands;
create policy commands_insert on workstation_commands
  for insert with check (
    tenant_id = app.current_tenant_id()
    and app.current_role_name() in ('owner','attendant','service')
  );

drop policy if exists commands_update on workstation_commands;
create policy commands_update on workstation_commands
  for update using (
    (workstation_id = app.current_workstation_id() and app.current_role_name() = 'device')
    or (tenant_id = app.current_tenant_id()
        and app.current_role_name() in ('owner','attendant','service'))
  )
  with check (
    (workstation_id = app.current_workstation_id() and app.current_role_name() = 'device')
    or tenant_id = app.current_tenant_id()
  );

-- ----------------------------------------------------------------------------
-- Heartbeats: device inserts for its own workstation; tenant reads.
-- ----------------------------------------------------------------------------
drop policy if exists heartbeats_read on workstation_heartbeats;
create policy heartbeats_read on workstation_heartbeats
  for select using (tenant_id = app.current_tenant_id());

drop policy if exists heartbeats_insert on workstation_heartbeats;
create policy heartbeats_insert on workstation_heartbeats
  for insert with check (
    workstation_id = app.current_workstation_id()
    and app.current_role_name() = 'device'
    and tenant_id = app.current_tenant_id()
  );

drop policy if exists heartbeats_delete on workstation_heartbeats;
create policy heartbeats_delete on workstation_heartbeats
  for delete using (
    tenant_id = app.current_tenant_id()
    and app.current_role_name() = 'service'
  );

-- ----------------------------------------------------------------------------
-- M-Pesa callback events: public callback role may insert; tenant reads own.
-- ----------------------------------------------------------------------------
drop policy if exists callbacks_insert on mpesa_callback_events;
create policy callbacks_insert on mpesa_callback_events
  for insert with check (app.current_role_name() = 'callback');

drop policy if exists callbacks_read on mpesa_callback_events;
create policy callbacks_read on mpesa_callback_events
  for select using (
    tenant_id = app.current_tenant_id()
    or app.current_role_name() in ('callback','service')
  );

-- ----------------------------------------------------------------------------
-- Customer kiosk access (unauthenticated workstation UI):
-- the API establishes a 'kiosk' context bound to ONE verified workstation.
-- The generic tenant policy is replaced here so a kiosk can only ever read
-- or create requests for its own workstation, never the whole tenant.
-- ----------------------------------------------------------------------------
drop policy if exists customer_session_requests_tenant_isolation on customer_session_requests;

drop policy if exists requests_tenant_read on customer_session_requests;
create policy requests_tenant_read on customer_session_requests
  for select using (
    (tenant_id = app.current_tenant_id() and app.current_role_name() <> 'kiosk')
    or (app.current_role_name() = 'kiosk'
        and tenant_id = app.current_tenant_id()
        and workstation_id = app.current_workstation_id())
  );

drop policy if exists requests_tenant_insert on customer_session_requests;
create policy requests_tenant_insert on customer_session_requests
  for insert with check (
    tenant_id = app.current_tenant_id()
    and app.current_role_name() in ('owner','attendant','service')
  );

drop policy if exists requests_kiosk_insert on customer_session_requests;
create policy requests_kiosk_insert on customer_session_requests
  for insert with check (
    app.current_role_name() = 'kiosk'
    and tenant_id = app.current_tenant_id()
    and workstation_id = app.current_workstation_id()
    and exists (
      select 1 from workstations w
       where w.id = customer_session_requests.workstation_id
         and w.tenant_id = customer_session_requests.tenant_id
         and w.deleted_at is null
    )
  );

drop policy if exists requests_update on customer_session_requests;
create policy requests_update on customer_session_requests
  for update using (
    tenant_id = app.current_tenant_id()
    and app.current_role_name() in ('owner','attendant','service')
  )
  with check (tenant_id = app.current_tenant_id());

-- ----------------------------------------------------------------------------
-- Audit logs: append-only (UPDATE/DELETE blocked by trigger + no policies),
-- tenant-scoped reads, platform admins see only platform-level (tenant null).
-- ----------------------------------------------------------------------------
drop policy if exists audit_read on audit_logs;
create policy audit_read on audit_logs
  for select using (
    tenant_id = app.current_tenant_id()
    or (app.is_platform_admin() and tenant_id is null)
  );

-- ----------------------------------------------------------------------------
-- Internal service role visibility for cross-tenant background jobs:
-- only non-financial operational tables (worker loops per tenant for money).
-- ----------------------------------------------------------------------------
drop policy if exists security_events_read on security_events;
create policy security_events_read on security_events
  for select using (
    tenant_id = app.current_tenant_id()
    or app.current_role_name() = 'service'
  );

-- ----------------------------------------------------------------------------
-- Final sanity: every table in public must have RLS enabled.
-- ----------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'r'
       and not c.relrowsecurity
  loop
    raise notice 'WARNING: RLS not enabled on public.%', r.relname;
  end loop;
end $$;
