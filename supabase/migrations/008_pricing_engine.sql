-- ============================================================================
-- Migration 008: Pricing Engine
-- Tenant-configured pricing. All amounts are computed server-side using these
-- rows; the browser only ever displays quotes returned by the backend.
-- ============================================================================

create table if not exists pricing_plans (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 80),
  description text,
  is_default  boolean not null default false,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid
);

create trigger pricing_plans_set_updated_at
  before update on pricing_plans
  for each row execute function app.set_updated_at();

alter table pricing_plans enable row level security;

create unique index if not exists uq_pricing_plans_default
  on pricing_plans (tenant_id) where is_default;

-- ----------------------------------------------------------------------------
create table if not exists pricing_rules (
  id                        uuid primary key default gen_random_uuid(),
  tenant_id                 uuid not null references tenants(id) on delete cascade,
  plan_id                   uuid not null references pricing_plans(id) on delete cascade,
  billing_method            text not null default 'hourly'
                            check (billing_method in ('hourly','per_minute','per_session')),
  hourly_rate               numeric(12,2) not null default 0 check (hourly_rate >= 0),
  per_minute_rate           numeric(12,4) not null default 0 check (per_minute_rate >= 0),
  session_rate              numeric(12,2) not null default 0 check (session_rate >= 0),
  minimum_minutes           integer not null default 10 check (minimum_minutes >= 1),
  maximum_minutes           integer not null default 480 check (maximum_minutes >= 1),
  increment_minutes         integer not null default 5 check (increment_minutes between 1 and 240),
  rounding_policy           text not null default 'up'
                            check (rounding_policy in ('up','down','nearest')),
  minimum_charge            numeric(12,2) not null default 0 check (minimum_charge >= 0),
  allow_custom_duration     boolean not null default true,
  allow_customer_self_selection boolean not null default true,
  is_active                 boolean not null default true,
  updated_at                timestamptz not null default now(),
  updated_by                uuid,
  check (maximum_minutes > minimum_minutes)
);

create trigger pricing_rules_set_updated_at
  before update on pricing_rules
  for each row execute function app.set_updated_at();

alter table pricing_rules enable row level security;

-- One active rule set per tenant (v1). Multi-plan expansion keeps plan_id.
create unique index if not exists uq_pricing_rules_active
  on pricing_rules (tenant_id) where is_active;

-- ----------------------------------------------------------------------------
-- Fixed packages (e.g. "2 hours @ KSh 90").
-- ----------------------------------------------------------------------------
create table if not exists pricing_packages (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete cascade,
  plan_id          uuid references pricing_plans(id) on delete set null,
  name             text not null check (length(btrim(name)) between 1 and 80),
  duration_minutes integer not null check (duration_minutes between 1 and 1440),
  price            numeric(12,2) not null check (price >= 0),
  active           boolean not null default true,
  sort_order       integer not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create trigger pricing_packages_set_updated_at
  before update on pricing_packages
  for each row execute function app.set_updated_at();

alter table pricing_packages enable row level security;

create index if not exists idx_pricing_packages_tenant
  on pricing_packages (tenant_id, active, sort_order);
