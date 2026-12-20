-- ============================================================================
-- Migration 012: M-Pesa (Safaricom Daraja) integration
-- Per-tenant credentials are AES-256-GCM encrypted at rest using
-- PAYMENT_ENCRYPTION_KEY. Only non-secret columns are ever selected by the
-- API. A session is authorized ONLY from a verified success callback.
-- ============================================================================

create table if not exists payment_provider_configs (
  tenant_id                 uuid primary key references tenants(id) on delete cascade,
  provider                  text not null default 'mpesa_daraja',
  environment               text not null default 'sandbox' check (environment in ('sandbox','production')),
  consumer_key_encrypted    bytea,               -- AES-256-GCM
  consumer_secret_encrypted bytea,
  shortcode_encrypted       bytea,               -- Paybill/Till short code
  passkey_encrypted         bytea,               -- Daraja STK passkey
  callback_url              text,                -- full public callback URL
  account_reference         text,                -- e.g. business short name used on STK prompt
  is_active                 boolean not null default false,
  configured_at             timestamptz,
  configured_by             uuid,
  updated_at                timestamptz not null default now(),
  -- an active configuration must carry its credentials
  check (not is_active or (
    consumer_key_encrypted is not null and
    consumer_secret_encrypted is not null and
    shortcode_encrypted is not null and
    passkey_encrypted is not null and
    callback_url is not null
  ))
);

create trigger payment_provider_configs_set_updated_at
  before update on payment_provider_configs
  for each row execute function app.set_updated_at();

alter table payment_provider_configs enable row level security;

-- ----------------------------------------------------------------------------
-- Raw Daraja callback events. Unique checkout_request_id gives us
-- duplicate-callback protection: a retried callback conflicts on insert and is
-- recorded as duplicate_ignored instead of re-processing.
-- ----------------------------------------------------------------------------
create table if not exists mpesa_callback_events (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid references tenants(id) on delete set null,
  checkout_request_id text not null,
  merchant_request_id text,
  result_code         integer,
  result_description  text,
  receipt_number      text,
  amount              numeric(12,2),
  phone               text,
  raw_payload         jsonb not null,
  processed           boolean not null default false,
  processed_at        timestamptz,
  processing_error    text,
  received_at         timestamptz not null default now(),
  unique (checkout_request_id)
);

alter table mpesa_callback_events enable row level security;

create index if not exists idx_callbacks_tenant_received
  on mpesa_callback_events (tenant_id, received_at desc);
create index if not exists idx_callbacks_unprocessed
  on mpesa_callback_events (received_at) where not processed;
