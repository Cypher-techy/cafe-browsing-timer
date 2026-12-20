-- ============================================================================
-- Migration 004: Business Profiles (tenant branding / identity)
-- Every field here is tenant-owned and drives dynamic branding across the
-- owner dashboard, attendant dashboard, customer screens and receipts.
-- The business name is NEVER hardcoded in application components.
-- ============================================================================

create table if not exists business_profiles (
  tenant_id            uuid primary key references tenants(id) on delete cascade,
  business_name        text not null check (length(btrim(business_name)) between 2 and 160),
  description          text,
  logo                 bytea,
  logo_mime            text check (logo_mime is null or logo_mime in ('image/png','image/jpeg','image/webp','image/svg+xml')),
  physical_location    text,
  phone                text check (phone is null or phone ~ '^\+?[0-9]{7,15}$'),
  email                text check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  website              text,
  currency             text not null default 'KES' check (length(currency) = 3),
  receipt_footer       text default 'Thank you for your visit.',
  welcome_message      text default 'Welcome! Select your browsing time to get started.',
  tax_enabled          boolean not null default false,
  tax_rate             numeric(6,3) not null default 0 check (tax_rate >= 0 and tax_rate <= 100),
  tax_number           text,
  registration_number  text,
  updated_at           timestamptz not null default now(),
  updated_by           uuid
);

create trigger business_profiles_set_updated_at
  before update on business_profiles
  for each row execute function app.set_updated_at();

alter table business_profiles enable row level security;

create index if not exists idx_business_profiles_name on business_profiles (lower(business_name));
