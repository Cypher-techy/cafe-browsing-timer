-- ============================================================================
-- Migration 002: Tenants and Memberships
-- A tenant is one independently operated business. Every business-owned record
-- references tenants(id). Membership rows grant users access to tenants.
-- ============================================================================

create table if not exists tenants (
  id                   uuid primary key default gen_random_uuid(),
  name                 text not null check (length(btrim(name)) between 2 and 160),
  slug                 text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  category             text not null default 'CYBER_CAFE'
                       check (category in ('CYBER_CAFE','TRAINING_CENTRE','PUBLIC_LAB','SHARED_WORKSTATION','EDU_LAB','OTHER')),
  status               text not null default 'active'
                       check (status in ('active','pending_verification','suspended','disabled')),
  verification_status  text not null default 'unverified'
                       check (verification_status in ('unverified','pending','verified','rejected')),
  suspended_reason     text,
  country              text not null default 'KE',
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid
);

comment on table tenants is 'One row per independently operated business (multi-tenant root).';

create trigger tenants_set_updated_at
  before update on tenants
  for each row execute function app.set_updated_at();

-- Platform admin read policy is created in migration 020; enable RLS now so
-- the table is never exposed before policies exist.
alter table tenants enable row level security;

create index if not exists idx_tenants_status on tenants (status);
create index if not exists idx_tenants_created_at on tenants (created_at desc);

-- ----------------------------------------------------------------------------
-- Tenant memberships: a user may only access tenants they are assigned to.
-- Roles inside a tenant: 'owner' | 'attendant'. Platform roles live separately.
-- ----------------------------------------------------------------------------
create table if not exists tenant_memberships (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade,
  user_id      uuid not null, -- FK to auth users added in migration 003
  role         text not null check (role in ('owner','attendant')),
  status       text not null default 'active'
               check (status in ('active','suspended','deactivated','invited')),
  permissions  jsonb not null default '{}'::jsonb,
  invited_by   uuid,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, user_id)
);

comment on column tenant_memberships.permissions is
  'Attendant permission flags, e.g. {"approve_cash":true,"lock_workstations":true,"view_reports":false}. Owners implicitly hold all tenant permissions.';

create trigger tenant_memberships_set_updated_at
  before update on tenant_memberships
  for each row execute function app.set_updated_at();

alter table tenant_memberships enable row level security;

create index if not exists idx_memberships_user on tenant_memberships (user_id, status);
create index if not exists idx_memberships_tenant_role on tenant_memberships (tenant_id, role, status);
