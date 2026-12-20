-- ============================================================================
-- Migration 018: Audit Logs
-- Append-only record of every sensitive action. The table is RLS-protected
-- and physically immutable (UPDATE/DELETE raise an exception).
-- ============================================================================

create table if not exists audit_logs (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid references tenants(id) on delete set null,
  actor_user_id  uuid,
  actor_type     text not null default 'user'
                 check (actor_type in ('user','device','system','platform_admin')),
  actor_label    text,                      -- denormalized name/email for display
  action         text not null,             -- e.g. 'session.authorize', 'workstation.lock'
  entity_type    text,
  entity_id      text,
  outcome        text not null default 'success' check (outcome in ('success','failure','denied')),
  metadata       jsonb not null default '{}'::jsonb,
  ip_address     text,
  user_agent     text,
  created_at     timestamptz not null default now()
);

alter table audit_logs enable row level security;

create index if not exists idx_audit_tenant_created
  on audit_logs (tenant_id, created_at desc);
create index if not exists idx_audit_actor
  on audit_logs (actor_user_id, created_at desc);
create index if not exists idx_audit_action
  on audit_logs (action, created_at desc);

-- ----------------------------------------------------------------------------
-- Immutability: audit records are never updated or deleted.
-- ----------------------------------------------------------------------------
create or replace function app.audit_logs_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_logs is append-only (UPDATE/DELETE not allowed)';
end;
$$;

drop trigger if exists trg_audit_logs_immutable on audit_logs;
create trigger trg_audit_logs_immutable
  before update or delete on audit_logs
  for each row execute function app.audit_logs_immutable();

-- ----------------------------------------------------------------------------
-- Append helper.
-- ----------------------------------------------------------------------------
create or replace function app.audit(
  p_tenant_id uuid,
  p_action text,
  p_entity_type text default null,
  p_entity_id text default null,
  p_metadata jsonb default '{}'::jsonb,
  p_outcome text default 'success',
  p_actor_user_id uuid default null,
  p_actor_type text default 'user',
  p_actor_label text default null,
  p_ip text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_id uuid;
begin
  insert into audit_logs (tenant_id, actor_user_id, actor_type, actor_label, action, entity_type, entity_id, outcome, metadata, ip_address)
  values (p_tenant_id, p_actor_user_id, p_actor_type, p_actor_label, p_action, p_entity_type, p_entity_id, p_outcome, p_metadata, p_ip)
  returning id into v_id;
  return v_id;
end;
$$;
