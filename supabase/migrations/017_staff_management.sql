-- ============================================================================
-- Migration 017: Staff Management (attendant invitations)
-- Owners invite attendants; attendants get explicit permission flags.
-- Attendants can never escalate: role and permissions columns are only
-- writable through owner-authorized backend endpoints (RLS + app checks).
-- ============================================================================

create table if not exists staff_invitations (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade,
  email        text not null check (email = lower(email)),
  role         text not null default 'attendant' check (role = 'attendant'),
  permissions  jsonb not null default '{}'::jsonb,
  token_hash   text not null,               -- sha256(token); plaintext shown once
  invited_by   uuid not null,               -- profiles.id of owner
  expires_at   timestamptz not null,
  accepted_at  timestamptz,
  accepted_by  uuid,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);

-- Only one live invitation per email per tenant.
create unique index if not exists uq_invitations_live_email
  on staff_invitations (tenant_id, email)
  where accepted_at is null and revoked_at is null;

alter table staff_invitations enable row level security;

create index if not exists idx_invitations_tenant_created
  on staff_invitations (tenant_id, created_at desc);

-- ----------------------------------------------------------------------------
-- Attendant permission catalogue (documented defaults applied by the API).
-- ----------------------------------------------------------------------------
create or replace function app.default_attendant_permissions()
returns jsonb
language sql stable
as $$
  select '{
    "view_workstations": true,
    "register_requests": true,
    "approve_cash": true,
    "start_sessions": true,
    "extend_sessions": true,
    "terminate_sessions": false,
    "lock_workstations": true,
    "unlock_workstations": false,
    "print_receipts": true,
    "view_transactions": true,
    "view_reports": false,
    "request_maintenance": true
  }'::jsonb;
$$;
