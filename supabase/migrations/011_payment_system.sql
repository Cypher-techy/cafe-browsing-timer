-- ============================================================================
-- Migration 011: Payment System (cash + M-Pesa records, attempts, refunds,
-- receipts)
-- Payments are only ever created by backend service code inside the same
-- transaction that authorizes the corresponding session.
-- ============================================================================

create table if not exists payments (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenants(id) on delete cascade,
  session_id          uuid references browsing_sessions(id) on delete set null,
  workstation_id      uuid references workstations(id) on delete set null,
  request_id          uuid references customer_session_requests(id) on delete set null,
  reference           text not null unique,             -- platform payment reference PAY-...
  method              text not null check (method in ('cash','mpesa')),
  amount              numeric(12,2) not null check (amount >= 0),
  currency            text not null default 'KES',
  status              text not null default 'pending'
                      check (status in ('pending','successful','failed','cancelled','refunded','reversed')),
  handled_by          uuid,                             -- profiles.id for cash
  transaction_ref     text,                             -- M-Pesa receipt number (Safaricom)
  mpesa_checkout_id   text,
  phone               text,
  paid_at             timestamptz,
  idempotency_key     text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create trigger payments_set_updated_at
  before update on payments
  for each row execute function app.set_updated_at();

alter table payments enable row level security;

create unique index if not exists uq_payments_idem
  on payments (tenant_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists idx_payments_tenant_status
  on payments (tenant_id, status, created_at desc);
create index if not exists idx_payments_session on payments (session_id);
create index if not exists idx_payments_checkout on payments (mpesa_checkout_id) where mpesa_checkout_id is not null;
create index if not exists idx_payments_tenant_method_day
  on payments (tenant_id, method, status, created_at);

-- Back-fill session <-> payment FK (added after both tables exist).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'browsing_sessions_payment_fk') then
    alter table browsing_sessions
      add constraint browsing_sessions_payment_fk
      foreign key (payment_id) references payments(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'session_extensions_payment_fk') then
    alter table session_extensions
      add constraint session_extensions_payment_fk
      foreign key (payment_id) references payments(id) on delete set null;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Payment attempts: audit trail of every provider interaction (STK push
-- initiation, callback receipt, manual cash confirmation).
-- Duplicate checkout_request_id is rejected by unique constraint -> the
-- duplicate-callback defence lives in the database itself.
-- ----------------------------------------------------------------------------
create table if not exists payment_attempts (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references tenants(id) on delete cascade,
  payment_id           uuid references payments(id) on delete set null,
  attempt_type         text not null check (attempt_type in ('stk_push','callback','cash_confirmation','reversal')),
  provider             text not null default 'mpesa_daraja' check (provider in ('mpesa_daraja','manual')),
  checkout_request_id  text,
  merchant_request_id  text,
  status               text not null check (status in ('initiated','success','failed','cancelled','timeout','duplicate_ignored')),
  amount               numeric(12,2),
  phone                text,
  result_code          integer,
  result_description   text,
  request_payload      jsonb not null default '{}'::jsonb,   -- sanitized (no secrets)
  response_payload     jsonb not null default '{}'::jsonb,
  error_message        text,
  created_at           timestamptz not null default now()
);

alter table payment_attempts enable row level security;

create unique index if not exists uq_attempts_checkout
  on payment_attempts (checkout_request_id)
  where checkout_request_id is not null;
create index if not exists idx_attempts_tenant_created
  on payment_attempts (tenant_id, created_at desc);
create index if not exists idx_attempts_payment on payment_attempts (payment_id, created_at desc);

-- ----------------------------------------------------------------------------
-- Refunds / reversals
-- ----------------------------------------------------------------------------
create table if not exists refunds (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references tenants(id) on delete cascade,
  payment_id         uuid not null references payments(id) on delete cascade,
  amount             numeric(12,2) not null check (amount > 0),
  currency           text not null default 'KES',
  reason             text not null,
  status             text not null default 'pending'
                     check (status in ('pending','completed','failed')),
  processed_by       uuid,
  mpesa_reversal_ref text,
  error_message      text,
  created_at         timestamptz not null default now(),
  processed_at       timestamptz,
  check (amount > 0)
);

alter table refunds enable row level security;

create index if not exists idx_refunds_tenant on refunds (tenant_id, created_at desc);

-- ----------------------------------------------------------------------------
-- Receipts: generated exactly once per successful payment (tenant-branded).
-- ----------------------------------------------------------------------------
create table if not exists receipts (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete cascade,
  payment_id     uuid not null unique references payments(id) on delete cascade,
  receipt_number text not null,
  issued_at      timestamptz not null default now(),
  issued_by      uuid,
  data           jsonb not null default '{}'::jsonb,  -- snapshot: branding + line items
  voided_at      timestamptz,
  created_at     timestamptz not null default now(),
  unique (tenant_id, receipt_number)
);

alter table receipts enable row level security;

create index if not exists idx_receipts_tenant_created
  on receipts (tenant_id, created_at desc);
