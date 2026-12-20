-- ============================================================================
-- Migration 010: Browsing Sessions (central session lifecycle)
-- Server-authoritative timer: expires_at is computed by the backend; agents
-- receive a signed lease and enforce it locally with a monotonic clock.
-- A partial unique index guarantees at most one live session per workstation,
-- preventing two attendants from allocating the same machine concurrently.
-- ============================================================================

create table if not exists browsing_sessions (
  id                       uuid primary key default gen_random_uuid(),
  tenant_id                uuid not null references tenants(id) on delete cascade,
  workstation_id           uuid not null references workstations(id) on delete cascade,
  request_id               uuid references customer_session_requests(id) on delete set null,
  payment_id               uuid,                         -- FK added in migration 011
  attendant_id             uuid,                         -- profiles.id who authorized
  status                   text not null default 'pending'
                           check (status in (
                             'pending','awaiting_payment','awaiting_cash_confirmation',
                             'authorized','active','paused','expired','terminated','cancelled'
                           )),
  approved_duration_minutes integer not null check (approved_duration_minutes > 0),
  amount_paid              numeric(12,2) not null default 0 check (amount_paid >= 0),
  currency                 text not null default 'KES',
  started_at               timestamptz,
  expires_at               timestamptz,                  -- server-authoritative end time
  paused_remaining_seconds integer,                      -- set while paused
  paused_at                timestamptz,
  ended_at                 timestamptz,
  end_reason               text,
  lease_issued_at          timestamptz,
  lease_expires_at         timestamptz,
  lease_signature          text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  created_by               uuid
);

create trigger browsing_sessions_set_updated_at
  before update on browsing_sessions
  for each row execute function app.set_updated_at();

alter table browsing_sessions enable row level security;

-- One live (non-terminal) session per workstation.
create unique index if not exists uq_sessions_one_live_per_workstation
  on browsing_sessions (workstation_id)
  where status in ('pending','awaiting_payment','awaiting_cash_confirmation',
                   'authorized','active','paused');

create index if not exists idx_sessions_tenant_status
  on browsing_sessions (tenant_id, status, created_at desc);
create index if not exists idx_sessions_expiry
  on browsing_sessions (status, expires_at)
  where status in ('authorized','active','paused');
create index if not exists idx_sessions_workstation_live
  on browsing_sessions (workstation_id) where status in ('authorized','active','paused');

-- FK: workstations.current_session_id (circular reference resolved here)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'workstations_current_session_fk') then
    alter table workstations
      add constraint workstations_current_session_fk
      foreign key (current_session_id) references browsing_sessions(id) on delete set null;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Session extensions (paid or complimentary) - every extension is logged.
-- ----------------------------------------------------------------------------
create table if not exists session_extensions (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete cascade,
  session_id        uuid not null references browsing_sessions(id) on delete cascade,
  payment_id        uuid,
  extended_minutes  integer not null check (extended_minutes > 0),
  reason            text not null check (reason in ('paid','complimentary')),
  previous_expires_at timestamptz,
  new_expires_at      timestamptz not null,
  notes             text,
  approved_by       uuid not null,
  created_at        timestamptz not null default now()
);

alter table session_extensions enable row level security;

create index if not exists idx_extensions_session on session_extensions (session_id, created_at desc);
create index if not exists idx_extensions_tenant on session_extensions (tenant_id, created_at desc);
