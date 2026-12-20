-- ============================================================================
-- Migration 005: Business Settings (operational configuration per tenant)
-- ============================================================================

create table if not exists business_settings (
  tenant_id                      uuid primary key references tenants(id) on delete cascade,
  timezone                       text not null default 'Africa/Nairobi',
  heartbeat_interval_seconds     integer not null default 20
                                 check (heartbeat_interval_seconds between 10 and 120),
  offline_threshold_seconds      integer not null default 75
                                 check (offline_threshold_seconds between 30 and 600),
  allow_customer_self_selection  boolean not null default true,
  allow_cash_payments            boolean not null default true,
  allow_mpesa_payments           boolean not null default false,
  session_extension_allowed      boolean not null default true,
  complimentary_extensions_allowed boolean not null default false,
  request_expiry_minutes         integer not null default 15
                                 check (request_expiry_minutes between 1 and 240),
  emergency_lock_requires_confirm boolean not null default true,
  receipt_format                 text not null default 'A5' check (receipt_format in ('A5','A4','thermal80')),
  workstation_grid_view          text not null default 'grid' check (workstation_grid_view in ('grid','table')),
  session_rules                 jsonb not null default '{}'::jsonb,
  updated_at                    timestamptz not null default now(),
  updated_by                    uuid
);

create trigger business_settings_set_updated_at
  before update on business_settings
  for each row execute function app.set_updated_at();

alter table business_settings enable row level security;
