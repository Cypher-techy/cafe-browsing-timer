-- ============================================================================
-- Migration 016: Notifications
-- Tenant-scoped, role-targeted in-app notifications. Real-time delivery uses
-- server-sent events polling this table. A payment notification is NEVER
-- proof of payment - only verified backend state authorizes a session.
-- ============================================================================

create table if not exists notifications (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete cascade,
  type           text not null check (type in (
                   'new_customer_request','pending_cash_approval',
                   'mpesa_payment_successful','mpesa_payment_failed',
                   'session_started','session_extended','session_expired',
                   'workstation_locked','workstation_unlocked',
                   'workstation_offline','workstation_online',
                   'agent_disconnected','maintenance_event','security_alert',
                   'staff_invited','payment_refunded'
                 )),
  title          text not null,
  body           text not null,
  severity       text not null default 'info' check (severity in ('info','warning','critical','success')),
  entity_type    text,
  entity_id      text,
  payload        jsonb not null default '{}'::jsonb,
  target_roles   text[] not null default '{owner,attendant}',
  target_user_id uuid,
  read_at        timestamptz,
  created_at     timestamptz not null default now()
);

alter table notifications enable row level security;

create index if not exists idx_notifications_tenant_created
  on notifications (tenant_id, created_at desc);
create index if not exists idx_notifications_unread
  on notifications (tenant_id, created_at desc) where read_at is null;
create index if not exists idx_notifications_target_user
  on notifications (target_user_id, created_at desc) where read_at is null;

-- ----------------------------------------------------------------------------
-- Helper used by service code to fan a notification out to a tenant's roles.
-- ----------------------------------------------------------------------------
create or replace function app.notify(
  p_tenant_id uuid,
  p_type text,
  p_title text,
  p_body text,
  p_severity text default 'info',
  p_entity_type text default null,
  p_entity_id text default null,
  p_payload jsonb default '{}'::jsonb,
  p_target_roles text[] default '{owner,attendant}',
  p_target_user_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_id uuid;
begin
  insert into notifications (tenant_id, type, title, body, severity, entity_type, entity_id, payload, target_roles, target_user_id)
  values (p_tenant_id, p_type, p_title, p_body, p_severity, p_entity_type, p_entity_id, p_payload, p_target_roles, p_target_user_id)
  returning id into v_id;
  return v_id;
end;
$$;
