-- ============================================================================
-- Migration 006: Workstations
-- A workstation is one managed computer in a tenant's fleet. Operational
-- status is updated by the platform (heartbeat monitoring / session engine),
-- never trusted from client input.
-- ============================================================================

create table if not exists workstations (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references tenants(id) on delete cascade,
  code               text not null check (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$'),
  name               text not null check (length(btrim(name)) between 1 and 120),
  operating_system   text not null default 'linux'
                     check (operating_system in ('windows','linux','macos','other')),
  os_version         text,
  status             text not null default 'locked'
                     check (status in ('available','occupied','locked','offline','maintenance')),
  agent_version      text,
  agent_health       jsonb not null default '{}'::jsonb,
  last_heartbeat_at  timestamptz,
  current_session_id uuid,          -- FK added in migration 010
  location_label     text,
  notes              text,
  registered_by      uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz,   -- soft delete
  unique (tenant_id, code)
);

comment on table workstations is 'Managed computers. Status transitions are platform-driven; offline derives from heartbeat staleness.';

create trigger workstations_set_updated_at
  before update on workstations
  for each row execute function app.set_updated_at();

alter table workstations enable row level security;

create index if not exists idx_workstations_tenant_status
  on workstations (tenant_id, status) where deleted_at is null;
create index if not exists idx_workstations_heartbeat
  on workstations (last_heartbeat_at) where deleted_at is null;
create index if not exists idx_workstations_tenant_os
  on workstations (tenant_id, operating_system) where deleted_at is null;

-- ----------------------------------------------------------------------------
-- Maintenance logs
-- ----------------------------------------------------------------------------
create table if not exists workstation_maintenance_logs (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete cascade,
  workstation_id uuid not null references workstations(id) on delete cascade,
  reason         text not null,
  started_at     timestamptz not null default now(),
  ended_at       timestamptz,
  ended_by       uuid,
  created_by     uuid
);

alter table workstation_maintenance_logs enable row level security;

create index if not exists idx_maintenance_workstation
  on workstation_maintenance_logs (workstation_id, started_at desc);
create index if not exists idx_maintenance_tenant
  on workstation_maintenance_logs (tenant_id, started_at desc);
