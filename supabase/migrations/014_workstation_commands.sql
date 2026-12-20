-- ============================================================================
-- Migration 014: Workstation Commands and Events
-- Commands are durable rows in the database (persistent queue). The agent
-- polls for queued commands, executes them and acknowledges with the command
-- id + result. Status transitions:
--   queued -> delivered -> acknowledged | failed | expired | cancelled
-- The dashboard only reports 'acknowledged' as done; an offline workstation
-- stays 'queued' (reported as unreachable), never as executed.
-- ============================================================================

create table if not exists workstation_commands (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete cascade,
  workstation_id    uuid not null references workstations(id) on delete cascade,
  command_type      text not null
                    check (command_type in (
                      'LOCK','UNLOCK','START_SESSION','PAUSE_SESSION','RESUME_SESSION',
                      'EXTEND_SESSION','TERMINATE_SESSION','ENTER_MAINTENANCE',
                      'EXIT_MAINTENANCE','SYNC_STATE','UPDATE_CONFIGURATION'
                    )),
  payload           jsonb not null default '{}'::jsonb,   -- includes signed lease for START_SESSION
  status            text not null default 'queued'
                    check (status in ('queued','delivered','acknowledged','failed','expired','cancelled')),
  seq               bigint not null,                      -- per-device monotonic sequence (anti-replay)
  signature         text not null,                        -- HMAC-SHA256 over canonical command fields
  issued_by         uuid,                                 -- profiles.id, null = system
  issued_by_role    text,
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null,
  delivered_at      timestamptz,
  acknowledged_at   timestamptz,
  ack_payload       jsonb,
  error_message     text,
  attempt_count     integer not null default 0,
  last_attempt_at   timestamptz,
  unique (workstation_id, seq)
);

alter table workstation_commands enable row level security;

create index if not exists idx_commands_poll
  on workstation_commands (workstation_id, status, created_at)
  where status in ('queued','delivered');
create index if not exists idx_commands_tenant_status
  on workstation_commands (tenant_id, status, created_at desc);
create index if not exists idx_commands_expiry
  on workstation_commands (status, expires_at)
  where status in ('queued','delivered');

-- ----------------------------------------------------------------------------
-- Workstation events: operational history (lock/unlock/offline/online/session).
-- ----------------------------------------------------------------------------
create table if not exists workstation_events (
  id             bigserial primary key,
  tenant_id      uuid not null references tenants(id) on delete cascade,
  workstation_id uuid not null references workstations(id) on delete cascade,
  event_type     text not null,
  severity       text not null default 'info' check (severity in ('info','warning','critical')),
  message        text not null,
  payload        jsonb not null default '{}'::jsonb,
  actor_user_id  uuid,
  created_at     timestamptz not null default now()
);

alter table workstation_events enable row level security;

create index if not exists idx_events_workstation_created
  on workstation_events (workstation_id, created_at desc);
create index if not exists idx_events_tenant_created
  on workstation_events (tenant_id, created_at desc);
