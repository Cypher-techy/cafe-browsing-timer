-- ============================================================================
-- Migration 009: Customer Session Requests
-- Created by the customer-facing workstation UI (or attendant on behalf of a
-- walk-in). A cash request never unlocks anything by itself: it stays
-- 'awaiting_cash_confirmation' until an authorized approver confirms receipt.
-- ============================================================================

create table if not exists customer_session_requests (
  id                      uuid primary key default gen_random_uuid(),
  tenant_id               uuid not null references tenants(id) on delete cascade,
  workstation_id          uuid not null references workstations(id) on delete cascade,
  request_code            text not null unique,          -- public reference, e.g. REQ-8F3K2Q
  duration_minutes        integer not null check (duration_minutes > 0),
  quoted_amount           numeric(12,2) not null check (quoted_amount >= 0),
  currency                text not null default 'KES',
  payment_method          text not null check (payment_method in ('cash','mpesa')),
  status                  text not null default 'awaiting_payment'
                          check (status in (
                            'awaiting_payment',        -- customer choosing / entering phone
                            'awaiting_cash_confirmation', -- cash chosen, waiting for attendant
                            'mpesa_pending',           -- STK push sent, awaiting verified callback
                            'approved',
                            'rejected',
                            'cancelled',
                            'expired',
                            'failed'
                          )),
  customer_phone          text check (customer_phone is null or customer_phone ~ '^\+?[0-9]{9,15}$'),
  pricing_snapshot        jsonb not null default '{}'::jsonb,  -- rule values used for the quote
  actual_amount_received  numeric(12,2) check (actual_amount_received is null or actual_amount_received >= 0),
  approved_duration_minutes integer check (approved_duration_minutes is null or approved_duration_minutes > 0),
  handled_by              uuid,                          -- profiles.id of approver
  rejected_reason         text,
  idempotency_key         text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  expires_at              timestamptz not null default now() + interval '15 minutes',
  unique (tenant_id, idempotency_key)
);

create unique index if not exists uq_requests_idem
  on customer_session_requests (tenant_id, idempotency_key)
  where idempotency_key is not null;

create trigger customer_session_requests_set_updated_at
  before update on customer_session_requests
  for each row execute function app.set_updated_at();

alter table customer_session_requests enable row level security;

create index if not exists idx_requests_tenant_status
  on customer_session_requests (tenant_id, status, created_at desc);
create index if not exists idx_requests_workstation
  on customer_session_requests (workstation_id, status);
create index if not exists idx_requests_expiry
  on customer_session_requests (status, expires_at)
  where status in ('awaiting_payment','awaiting_cash_confirmation','mpesa_pending');
