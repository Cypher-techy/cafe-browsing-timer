-- ============================================================================
-- Migration 013: Workstation Heartbeats
-- Heartbeats arrive every 10-120s (tenant-configured). The platform derives
-- online/offline status from heartbeat staleness; a workstation is never
-- marked online without a valid authenticated heartbeat.
-- ============================================================================

create table if not exists workstation_heartbeats (
  id                 bigserial primary key,
  tenant_id          uuid not null references tenants(id) on delete cascade,
  workstation_id     uuid not null references workstations(id) on delete cascade,
  device_id          uuid references workstation_devices(id) on delete set null,
  received_at        timestamptz not null default now(),
  agent_version      text,
  operating_system   text,
  health             jsonb not null default '{}'::jsonb,
  session_id         uuid,
  session_status     text,
  remaining_seconds  integer,
  remote_address     text
);

alter table workstation_heartbeats enable row level security;

create index if not exists idx_heartbeats_workstation_received
  on workstation_heartbeats (workstation_id, received_at desc);
create index if not exists idx_heartbeats_tenant_received
  on workstation_heartbeats (tenant_id, received_at desc);

-- Prune old heartbeat rows (worker also prunes; this keeps the table lean).
create or replace function app.prune_heartbeats(p_keep_days integer default 7)
returns bigint
language plpgsql
as $$
declare
  v_deleted bigint;
begin
  delete from workstation_heartbeats
   where received_at < now() - make_interval(days => greatest(p_keep_days, 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
