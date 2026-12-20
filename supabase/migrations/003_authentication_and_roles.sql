-- ============================================================================
-- Migration 03: Authentication and Roles
-- Local credential store (AUTH_PROVIDER=local) + profiles + platform admins.
-- NOTE: On Supabase you may replace auth_users usage with Supabase Auth
-- (auth.users) - see supabase/migrations/README.md for the adapter note.
-- The public API NEVER grants platform_super_admin; it is provisioned only
-- through the offline `npm run provision:admin` procedure.
-- ============================================================================

create table if not exists auth_users (
  id                   uuid primary key default gen_random_uuid(),
  email                text not null unique
                       check (email = lower(email) and length(email) between 5 and 254),
  password_hash        text not null,
  password_salt        text not null,
  password_algo        text not null default 'scrypt',
  status               text not null default 'active'
                       check (status in ('active','locked','pending')),
  failed_attempts      integer not null default 0,
  locked_until         timestamptz,
  last_login_at        timestamptz,
  password_changed_at  timestamptz not null default now(),
  recovery_token_hash  text,
  recovery_expires_at  timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create trigger auth_users_set_updated_at
  before update on auth_users
  for each row execute function app.set_updated_at();

alter table auth_users enable row level security;

-- ----------------------------------------------------------------------------
-- Profiles: user-facing identity attached to an auth user.
-- ----------------------------------------------------------------------------
create table if not exists profiles (
  id                       uuid primary key references auth_users(id) on delete cascade,
  full_name                text not null check (length(btrim(full_name)) between 2 and 120),
  phone                    text check (phone is null or phone ~ '^\+?[0-9]{7,15}$'),
  avatar_url               text,
  locale                   text not null default 'en',
  notification_preferences jsonb not null default
      '{"in_app": true, "new_request": true, "cash_approval": true, "mpesa_events": true, "session_events": true, "workstation_events": true, "security_alerts": true}'::jsonb,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on profiles
  for each row execute function app.set_updated_at();

alter table profiles enable row level security;

-- Now attach the membership FK that requires auth_users.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'tenant_memberships_user_fk'
  ) then
    alter table tenant_memberships
      add constraint tenant_memberships_user_fk
      foreign key (user_id) references auth_users(id) on delete cascade;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Platform administrators (provisioned offline only - never via public API).
-- ----------------------------------------------------------------------------
create table if not exists platform_admins (
  user_id    uuid primary key references auth_users(id) on delete cascade,
  role       text not null default 'platform_super_admin'
             check (role in ('platform_super_admin','platform_support')),
  granted_at timestamptz not null default now(),
  granted_by uuid,
  active     boolean not null default true
);

alter table platform_admins enable row level security;

-- ----------------------------------------------------------------------------
-- Password reset tokens (hashed at rest).
-- ----------------------------------------------------------------------------
create table if not exists password_reset_tokens (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth_users(id) on delete cascade,
  token_hash  text not null,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

alter table password_reset_tokens enable row level security;

create index if not exists idx_reset_tokens_user on password_reset_tokens (user_id, expires_at desc);

-- ----------------------------------------------------------------------------
-- Auth hardening: automatic lockout support helper.
-- ----------------------------------------------------------------------------
create or replace function app.record_failed_login(p_user_id uuid)
returns void
language plpgsql
as $$
declare
  v_attempts integer;
begin
  update auth_users
     set failed_attempts = failed_attempts + 1,
         locked_until = case when failed_attempts + 1 >= 8
                             then now() + interval '15 minutes'
                             else locked_until end,
         status = case when failed_attempts + 1 >= 8 then 'locked' else status end
   where id = p_user_id
   returning failed_attempts into v_attempts;
end;
$$;

create or replace function app.record_successful_login(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  update auth_users
     set failed_attempts = 0,
         locked_until = null,
         status = case when status = 'locked' then 'active' else status end,
         last_login_at = now()
   where id = p_user_id;
end;
$$;
