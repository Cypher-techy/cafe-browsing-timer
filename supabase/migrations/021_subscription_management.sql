-- ============================================================================
-- Migration 021: Subscription Management + Secure Registration RPCs
-- Platform plans, tenant subscriptions, feature limits, plus the SECURITY
-- DEFINER registration/invitation functions that are the ONLY paths that
-- create auth users and tenants. There is deliberately no public endpoint
-- that can grant platform_super_admin.
-- ============================================================================

create table if not exists subscription_plans (
  id                 uuid primary key default gen_random_uuid(),
  code               text not null unique,
  name               text not null,
  description        text,
  price              numeric(12,2) not null default 0 check (price >= 0),
  currency           text not null default 'KES',
  billing_interval   text not null default 'monthly' check (billing_interval in ('monthly','yearly')),
  max_workstations   integer not null default 5 check (max_workstations > 0),
  max_attendants     integer not null default 2 check (max_attendants >= 0),
  max_sessions_per_day integer check (max_sessions_per_day is null or max_sessions_per_day > 0),
  features           jsonb not null default '{}'::jsonb,
  active             boolean not null default true,
  sort_order         integer not null default 0,
  created_at         timestamptz not null default now()
);

alter table subscription_plans enable row level security;

drop policy if exists subscription_plans_read on subscription_plans;
create policy subscription_plans_read on subscription_plans
  for select using (active or app.is_platform_admin());

create table if not exists tenant_subscriptions (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null unique references tenants(id) on delete cascade,
  plan_id              uuid not null references subscription_plans(id),
  status               text not null default 'trialing'
                       check (status in ('trialing','active','past_due','cancelled','suspended')),
  started_at           timestamptz not null default now(),
  trial_ends_at        timestamptz,
  current_period_start timestamptz not null default now(),
  current_period_end   timestamptz not null default now() + interval '30 days',
  cancelled_at         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create trigger tenant_subscriptions_set_updated_at
  before update on tenant_subscriptions
  for each row execute function app.set_updated_at();

alter table tenant_subscriptions enable row level security;

drop policy if exists tenant_subscriptions_read on tenant_subscriptions;
create policy tenant_subscriptions_read on tenant_subscriptions
  for select using (tenant_id = app.current_tenant_id() or app.is_platform_admin());

create table if not exists tenant_feature_limits (
  tenant_id         uuid primary key references tenants(id) on delete cascade,
  max_workstations  integer not null default 5 check (max_workstations > 0),
  max_attendants    integer not null default 2 check (max_attendants >= 0),
  max_sessions_per_day integer,
  overrides         jsonb not null default '{}'::jsonb,
  updated_at        timestamptz not null default now(),
  updated_by        uuid
);

create trigger tenant_feature_limits_set_updated_at
  before update on tenant_feature_limits
  for each row execute function app.set_updated_at();

alter table tenant_feature_limits enable row level security;

drop policy if exists tenant_feature_limits_isolation on tenant_feature_limits;
create policy tenant_feature_limits_isolation on tenant_feature_limits
  for all using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

-- Grants for the new tables
grant select, insert, update, delete on subscription_plans, tenant_subscriptions, tenant_feature_limits to app_api;
grant usage, select on all sequences in schema public to app_api;

-- Seed default plans (platform admin can adjust later)
insert into subscription_plans (code, name, description, price, max_workstations, max_attendants, features, sort_order) values
  ('starter', 'Starter', 'Small cyber cafe up to 5 workstations', 0, 5, 2, '{"reports": true, "mpesa": true, "android": true}', 1),
  ('standard', 'Standard', 'Growing business up to 20 workstations', 2500, 20, 5, '{"reports": true, "mpesa": true, "android": true, "priority_support": true}', 2),
  ('business', 'Business', 'Multi-floor operations, unlimited staff', 6500, 100, 25, '{"reports": true, "mpesa": true, "android": true, "priority_support": true, "multi_site": true}', 3)
on conflict (code) do nothing;

-- ============================================================================
-- SECURITY DEFINER: create an attendant account (used by invitation accept).
-- Password hashing happens in the application layer (scrypt); only the hash
-- and salt reach this function.
-- ============================================================================
create or replace function app.create_attendant_account(
  p_tenant_id uuid,
  p_email text,
  p_full_name text,
  p_phone text,
  p_password_hash text,
  p_password_salt text,
  p_permissions jsonb default '{}'::jsonb,
  p_invited_by uuid default null
)
returns table (user_id uuid, created boolean)
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_user uuid;
  v_exists boolean;
  v_perm jsonb;
begin
  if current_setting('app.role', true) = 'owner' then
    if p_tenant_id is null or p_tenant_id <> app.current_tenant_id() or not app.is_tenant_owner() then
      raise exception 'not authorized';
    end if;
  elsif current_setting('app.role', true) <> 'service' then
    raise exception 'not authorized';
  end if;

  if not exists (select 1 from tenants where id = p_tenant_id and status = 'active') then
    raise exception 'tenant not active';
  end if;

  select exists(select 1 from auth_users where email = lower(p_email)) into v_exists;
  v_perm := coalesce(p_permissions, '{}'::jsonb) || app.default_attendant_permissions();

  if v_exists then
    select id into v_user from auth_users where email = lower(p_email);
    -- attach existing user to this tenant if not already a member
    -- NB: no ON CONFLICT target here - OUT params named tenant_id/user_id make
    -- the conflict column list ambiguous to the plpgsql parser.
    update tenant_memberships m
       set status = 'active', permissions = v_perm
     where m.tenant_id = p_tenant_id and m.user_id = v_user;
    if not found then
      insert into tenant_memberships (tenant_id, user_id, role, status, permissions, invited_by)
      values (p_tenant_id, v_user, 'attendant', 'active', v_perm, p_invited_by);
    end if;
  else
    insert into auth_users (email, password_hash, password_salt)
    values (lower(p_email), p_password_hash, p_password_salt)
    returning id into v_user;
    insert into profiles (id, full_name, phone) values (v_user, p_full_name, p_phone);
    insert into tenant_memberships (tenant_id, user_id, role, status, permissions, invited_by)
    values (p_tenant_id, v_user, 'attendant', 'active', v_perm, p_invited_by);
  end if;

  return query select v_user, not v_exists;
end;
$$;

-- ============================================================================
-- SECURITY DEFINER: accept a staff invitation token -> creates/attaches the
-- attendant account in one transaction.
-- ============================================================================
create or replace function app.accept_staff_invitation(
  p_token text,
  p_full_name text,
  p_password_hash text,
  p_password_salt text,
  p_phone text default null
)
returns table (tenant_id uuid, user_id uuid, role text)
language plpgsql
security definer
set search_path = public, app
as $$
declare
  inv record;
  v_user uuid;
  v_exists boolean;
  v_perm jsonb;
begin
  select * into inv
    from staff_invitations
   where token_hash = encode(digest(p_token, 'sha256'), 'hex')
     and accepted_at is null
     and revoked_at is null
     and expires_at > now()
   for update;

  if not found then
    raise exception 'invalid_or_expired_invitation';
  end if;

  select exists(select 1 from auth_users where email = inv.email) into v_exists;
  v_perm := inv.permissions || app.default_attendant_permissions();

  if v_exists then
    select id into v_user from auth_users where email = inv.email;
  else
    insert into auth_users (email, password_hash, password_salt)
    values (inv.email, p_password_hash, p_password_salt)
    returning id into v_user;
    insert into profiles (id, full_name, phone) values (v_user, p_full_name, p_phone);
  end if;

  -- NB: update-then-insert (no ON CONFLICT) - OUT params make the conflict
  -- column list ambiguous to the plpgsql parser.
  update tenant_memberships m
     set status = 'active', permissions = v_perm
   where m.tenant_id = inv.tenant_id and m.user_id = v_user;
  if not found then
    insert into tenant_memberships (tenant_id, user_id, role, status, permissions, invited_by)
    values (inv.tenant_id, v_user, 'attendant', 'active', v_perm, inv.invited_by);
  end if;

  update staff_invitations set accepted_at = now(), accepted_by = v_user where id = inv.id;

  return query select inv.tenant_id, v_user, 'attendant'::text;
end;
$$;

-- ============================================================================
-- SECURITY DEFINER: full tenant registration - creates auth user, profile,
-- tenant, owner membership, business profile/settings, default pricing and a
-- trial subscription atomically. This is the ONLY public path to an owner
-- account. It can never create platform administrators.
-- ============================================================================
create or replace function app.register_tenant(
  p_business_name text,
  p_owner_name text,
  p_email text,
  p_phone text,
  p_password_hash text,
  p_password_salt text,
  p_location text default null,
  p_slug text default null
)
returns table (tenant_id uuid, user_id uuid, slug text)
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_user uuid;
  v_tenant uuid;
  v_slug text;
  v_plan uuid;
  v_plan_code text;
  v_ws_limit integer;
  v_att_limit integer;
  v_trial_days integer;
  v_base_slug text;
  v_n integer := 0;
begin
  if p_email is null or p_email <> lower(p_email) then
    p_email := lower(coalesce(p_email, ''));
  end if;

  if exists (select 1 from auth_users where email = lower(p_email)) then
    raise exception 'email_already_registered';
  end if;

  if exists (
    select 1 from platform_settings
     where key = 'features' and (value->>'registration_open')::boolean = false
  ) then
    raise exception 'registration_closed';
  end if;

  -- slug
  v_base_slug := coalesce(
    nullif(p_slug, ''),
    regexp_replace(lower(btrim(p_business_name)), '[^a-z0-9]+', '-', 'g')
  );
  v_base_slug := trim(both '-' from v_base_slug);
  if length(v_base_slug) < 2 then
    v_base_slug := 'business';
  end if;
  v_slug := v_base_slug;
  while exists (select 1 from tenants where tenants.slug = v_slug) loop
    v_n := v_n + 1;
    v_slug := v_base_slug || '-' || v_n;
    exit when v_n > 1000;
  end loop;

  -- user + profile
  insert into auth_users (email, password_hash, password_salt)
  values (lower(p_email), p_password_hash, p_password_salt)
  returning id into v_user;
  insert into profiles (id, full_name, phone) values (v_user, p_owner_name, p_phone);

  -- tenant + owner membership
  insert into tenants (name, slug, category, status, created_by, verification_status)
  values (btrim(p_business_name), v_slug, 'CYBER_CAFE', 'active', v_user,
          case when (select (value->>'business_verification')::boolean from platform_settings where key = 'features')
               then 'pending' else 'unverified' end)
  returning id into v_tenant;

  insert into tenant_memberships (tenant_id, user_id, role, status)
  values (v_tenant, v_user, 'owner', 'active');

  -- business identity + settings
  insert into business_profiles (tenant_id, business_name, physical_location, email, phone, updated_by)
  values (v_tenant, btrim(p_business_name), p_location, lower(p_email), p_phone, v_user);

  insert into business_settings (tenant_id) values (v_tenant);

  -- default pricing (KES 50/hour illustrative default - owner must configure)
  insert into pricing_plans (tenant_id, name, is_default, created_by)
  values (v_tenant, 'Standard pricing', true, v_user);

  insert into pricing_rules (tenant_id, plan_id, billing_method, hourly_rate, updated_by)
  select v_tenant, p.id, 'hourly', 50.00, v_user
    from pricing_plans p
   where p.tenant_id = v_tenant and p.is_default;

  -- trial subscription + limits
  select id, code, max_workstations, max_attendants into v_plan, v_plan_code, v_ws_limit, v_att_limit
    from subscription_plans where code = 'starter';

  select coalesce((value->>'trial_days')::int, 14) into v_trial_days
    from platform_settings where key = 'limits';

  insert into tenant_subscriptions (tenant_id, plan_id, status, trial_ends_at, current_period_end)
  values (v_tenant, v_plan, 'trialing', now() + make_interval(days => v_trial_days),
          now() + make_interval(days => v_trial_days));

  insert into tenant_feature_limits (tenant_id, max_workstations, max_attendants)
  values (v_tenant, v_ws_limit, v_att_limit);

  perform app.audit(v_tenant, 'tenant.register', 'tenant', v_tenant::text,
                   jsonb_build_object('slug', v_slug, 'plan', v_plan_code),
                   'success', v_user, 'user', p_owner_name);

  return query select v_tenant, v_user, v_slug;
end;
$$;

-- ============================================================================
-- SECURITY DEFINER: credential lookup for login (auth_users is revoked from
-- app_api; the application verifies scrypt hashes outside the database).
-- ============================================================================
create or replace function app.authenticate_user(p_email text)
returns table (
  user_id uuid,
  password_hash text,
  password_salt text,
  status text,
  locked_until timestamptz,
  failed_attempts integer
)
language sql
stable
security definer
set search_path = public, app
as $$
  select id, password_hash, password_salt, status, locked_until, failed_attempts
    from auth_users
   where email = lower(p_email);
$$;

-- SECURITY DEFINER: issue a password reset token (plaintext returned once to
-- the caller for delivery; only the hash is stored).
create or replace function app.create_password_reset(p_email text)
returns text
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_user uuid;
  v_token text;
begin
  select id into v_user from auth_users where email = lower(p_email) and status = 'active';
  if v_user is null then
    -- do not reveal whether the account exists
    return null;
  end if;
  v_token := encode(gen_random_bytes(32), 'hex');
  insert into password_reset_tokens (user_id, token_hash, expires_at)
  values (v_user, encode(digest(v_token, 'sha256'), 'hex'), now() + interval '30 minutes');
  return v_token;
end;
$$;

create or replace function app.consume_password_reset(
  p_token text,
  p_password_hash text,
  p_password_salt text
)
returns uuid
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_user uuid;
begin
  select user_id into v_user
    from password_reset_tokens
   where token_hash = encode(digest(p_token, 'sha256'), 'hex')
     and used_at is null
     and expires_at > now()
   for update;
  if v_user is null then
    raise exception 'invalid_or_expired_token';
  end if;
  update password_reset_tokens set used_at = now() where user_id = v_user and used_at is null;
  update auth_users
     set password_hash = p_password_hash,
         password_salt = p_password_salt,
         password_changed_at = now(),
         failed_attempts = 0,
         locked_until = null,
         status = 'active'
   where id = v_user;
  return v_user;
end;
$$;

create or replace function app.set_user_password(
  p_user_id uuid,
  p_password_hash text,
  p_password_salt text
)
returns void
language plpgsql
security definer
set search_path = public, app
as $$
begin
  update auth_users
     set password_hash = p_password_hash,
         password_salt = p_password_salt,
         password_changed_at = now(),
         failed_attempts = 0,
         locked_until = null
   where id = p_user_id;
end;
$$;

-- Login audit helper (auth_users is not directly writable by app_api)
create or replace function app.get_my_profile(p_user_id uuid)
returns table (full_name text, phone text, notification_preferences jsonb)
language sql
stable
security definer
set search_path = public, app
as $$
  select full_name, phone, notification_preferences from profiles where id = p_user_id;
$$;
