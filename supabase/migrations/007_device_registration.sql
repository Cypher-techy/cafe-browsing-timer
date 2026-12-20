-- ============================================================================
-- Migration 007: Device Registration (workstation agent identity)
--
-- Flow:
--   1. Owner registers a workstation in the dashboard -> one-time claim token.
--   2. Agent calls POST /api/agent/register with the token + host facts.
--   3. Platform returns device_id, device_secret and lease_key ONCE.
--   4. Server stores only sha256(device_secret) for authentication plus an
--      encrypted copy (keyed by DEVICE_COMMAND_SECRET_SEED) so it can sign
--      outgoing commands and session leases. Secrets never leave the server
--      through any authenticated API response.
-- ============================================================================

create table if not exists workstation_devices (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenants(id) on delete cascade,
  workstation_id      uuid not null unique references workstations(id) on delete cascade,
  device_public_id    text not null unique
                      check (device_public_id ~ '^dev_[A-Za-z0-9]{20,40}$'),
  secret_hash         text not null,            -- sha256(device_secret)
  secret_encrypted    bytea not null,           -- AES-256-GCM(secret) for command signing
  lease_key_hash      text not null,            -- sha256(lease_key)
  lease_key_encrypted bytea not null,           -- AES-256-GCM(lease_key) for lease signing
  status              text not null default 'active'
                      check (status in ('pending','active','revoked')),
  agent_os            text,
  agent_version       text,
  hostname            text,
  ip_address          text,
  command_seq         bigint not null default 0, -- monotonic anti-replay sequence
  registered_at       timestamptz not null default now(),
  last_seen_at        timestamptz,
  revoked_at          timestamptz,
  revoked_by          uuid,
  secret_rotated_at   timestamptz
);

comment on table workstation_devices is 'Per-workstation agent credentials. Device auth uses sha256 comparison; signing keys stay server-side.';

alter table workstation_devices enable row level security;

create index if not exists idx_devices_tenant on workstation_devices (tenant_id, status);

-- ----------------------------------------------------------------------------
-- One-time registration (claim) tokens issued by the owner/attendant.
-- ----------------------------------------------------------------------------
create table if not exists device_registration_tokens (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete cascade,
  workstation_id uuid not null references workstations(id) on delete cascade,
  token_hash     text not null,             -- sha256(token); plaintext shown once
  expires_at     timestamptz not null,
  used_at        timestamptz,
  created_by     uuid not null,
  created_at     timestamptz not null default now()
);

alter table device_registration_tokens enable row level security;

create index if not exists idx_reg_tokens_workstation
  on device_registration_tokens (workstation_id, expires_at desc);
