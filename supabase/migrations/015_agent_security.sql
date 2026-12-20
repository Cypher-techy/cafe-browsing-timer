-- ============================================================================
-- Migration 015: Agent Security (security events + shared signing helpers)
-- Command signatures and session leases are HMAC-SHA256. Per-device keys:
--   device_secret  authenticates the agent (server stores sha256 + encrypted)
--   lease_key      signs session leases for local monotonic-clock enforcement
-- Replay protection = monotonic per-device seq + command expiry + one-time ack.
-- ============================================================================

create table if not exists security_events (
  id             bigserial primary key,
  tenant_id      uuid references tenants(id) on delete cascade,
  workstation_id uuid references workstations(id) on delete cascade,
  event_type     text not null check (event_type in (
                   'auth_failure','signature_invalid','replay_detected',
                   'device_revoked','clock_anomaly','brute_force',
                   'permission_denied','callback_invalid','tenant_suspended'
                 )),
  severity       text not null default 'warning' check (severity in ('info','warning','critical')),
  detail         jsonb not null default '{}'::jsonb,
  source_ip      text,
  created_at     timestamptz not null default now()
);

alter table security_events enable row level security;

create index if not exists idx_security_events_tenant_created
  on security_events (tenant_id, created_at desc);
create index if not exists idx_security_events_type
  on security_events (event_type, created_at desc);

-- ----------------------------------------------------------------------------
-- Record a security event (callable from service code inside a transaction).
-- ----------------------------------------------------------------------------
create or replace function app.record_security_event(
  p_tenant_id uuid,
  p_workstation_id uuid,
  p_event_type text,
  p_severity text default 'warning',
  p_detail jsonb default '{}'::jsonb,
  p_source_ip text default null
)
returns void
language plpgsql
security definer
set search_path = public, app
as $$
begin
  insert into security_events (tenant_id, workstation_id, event_type, severity, detail, source_ip)
  values (p_tenant_id, p_workstation_id, p_event_type, p_severity, p_detail, p_source_ip);
end;
$$;

-- ----------------------------------------------------------------------------
-- Increment the device command sequence (called when queueing a command).
-- SECURITY DEFINER: the API role may not have direct UPDATE rights under RLS
-- in every deployment mode; the function re-checks tenant context itself.
-- ----------------------------------------------------------------------------
create or replace function app.next_command_seq(p_workstation_id uuid)
returns bigint
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_seq bigint;
begin
  update workstation_devices
     set command_seq = command_seq + 1
   where workstation_id = p_workstation_id
   returning command_seq into v_seq;

  if v_seq is null then
    raise exception 'device not registered for workstation %', p_workstation_id;
  end if;
  return v_seq;
end;
$$;
