-- ============================================================================
-- Migration 001: Platform Foundation
-- Schema helpers, session-context functions (RLS primitives), platform settings.
-- Compatible with Supabase PostgreSQL and vanilla PostgreSQL.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- app schema: internal helpers used by RLS policies and service functions.
-- ----------------------------------------------------------------------------
create schema if not exists app;

-- GUC-backed request context. The API layer calls app.set_session_context()
-- inside every transaction so RLS policies can enforce tenant isolation.
create or replace function app.current_user_id()
returns uuid
language sql stable parallel safe
as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create or replace function app.current_tenant_id()
returns uuid
language sql stable parallel safe
as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

create or replace function app.current_workstation_id()
returns uuid
language sql stable parallel safe
as $$ select nullif(current_setting('app.workstation_id', true), '')::uuid $$;

create or replace function app.current_role_name()
returns text
language sql stable parallel safe
as $$ select coalesce(nullif(current_setting('app.role', true), ''), 'anon') $$;

create or replace function app.is_platform_admin()
returns boolean
language sql stable parallel safe
as $$ select app.current_role_name() = 'platform_super_admin' $$;

-- Set (transaction-local) request context. Values are cleared on commit/rollback.
create or replace function app.set_session_context(
  p_user_id uuid default null,
  p_tenant_id uuid default null,
  p_role text default null,
  p_workstation_id uuid default null
)
returns void
language sql
as $$
  select set_config('app.user_id',  coalesce(p_user_id::text, ''), true),
         set_config('app.tenant_id', coalesce(p_tenant_id::text, ''), true),
         set_config('app.role',      coalesce(p_role, ''), true),
         set_config('app.workstation_id', coalesce(p_workstation_id::text, ''), true);
$$;

-- Standard updated_at trigger.
create or replace function app.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- Platform settings (global key/value configuration for the SaaS operator).
-- ----------------------------------------------------------------------------
create table if not exists platform_settings (
  key         text primary key,
  value       jsonb not null,
  description text,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);

comment on table platform_settings is 'Global platform configuration. Only platform super admins may modify.';

insert into platform_settings (key, value, description) values
  ('platform', '{"name": "CyberDeck", "tagline": "Universal cyber cafe operations platform", "default_currency": "KES", "default_timezone": "Africa/Nairobi"}'::jsonb, 'Platform identity'),
  ('features', '{"business_verification": false, "mpesa_enabled": true, "cash_enabled": true, "android_pwa": true, "registration_open": true}'::jsonb, 'Global feature flags'),
  ('limits', '{"max_workstations_free": 5, "max_attendants_free": 2, "trial_days": 14}'::jsonb, 'Default tenant limits')
on conflict (key) do nothing;

-- RLS: platform settings are platform-admin only (enforced fully in migration 020).
alter table platform_settings enable row level security;
