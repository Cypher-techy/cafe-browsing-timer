-- ============================================================================
-- Migration 027: security-definer fixes discovered by integration tests
--   1. Login lockout helpers were NOT SECURITY DEFINER, so app_api could not
--      update auth_users (login failed with "permission denied").
--   2. The public kiosk resolves workstations across tenants without a session
--      context; direct reads are invisible under RLS, so the lookup runs in a
--      SECURITY DEFINER function that returns only the whitelisted columns.
-- ============================================================================

-- 1. Auth hardening helpers (privileged writes to auth_users)
create or replace function app.record_failed_login(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, app
as $$
begin
  update auth_users
     set failed_attempts = failed_attempts + 1,
         locked_until = case when failed_attempts + 1 >= 8
                             then now() + interval '15 minutes'
                             else locked_until end,
         status = case when failed_attempts + 1 >= 8 then 'locked' else status end
   where id = p_user_id;
end;
$$;

create or replace function app.record_successful_login(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, app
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

-- 2. Public workstation lookup for the unauthenticated customer kiosk.
--    language sql avoids plpgsql OUT-parameter ambiguity entirely and the
--    column list is a deliberate whitelist: no secrets leave this function.
create or replace function app.public_workstation_info(p_code text)
returns table (
  workstation_id uuid,
  tenant_id uuid,
  code text,
  name text,
  status text,
  operating_system text,
  tenant_status text,
  business_name text,
  logo_mime text,
  welcome_message text,
  currency text,
  allow_cash_payments boolean,
  allow_mpesa_payments boolean,
  allow_customer_self_selection boolean,
  session_extension_allowed boolean
)
language sql
stable
security definer
set search_path = public, app
as $$
  select w.id, w.tenant_id, w.code, w.name, w.status, w.operating_system,
         t.status,
         bp.business_name, bp.logo_mime,
         coalesce(bp.welcome_message, ''),
         coalesce(bp.currency, 'KES'),
         coalesce(bs.allow_cash_payments, true),
         coalesce(bs.allow_mpesa_payments, false),
         coalesce(bs.allow_customer_self_selection, true),
         coalesce(bs.session_extension_allowed, true)
    from workstations w
    join tenants t on t.id = w.tenant_id
    left join business_profiles bp on bp.tenant_id = w.tenant_id
    left join business_settings bs on bs.tenant_id = w.tenant_id
   where lower(w.code) = lower(p_code)
     and w.deleted_at is null
     and t.status = 'active'
   limit 1;
$$;

-- The kiosk must be able to resolve any active workstation, so grant execute
-- to the API role (the function itself enforces the whitelist above).
grant execute on function app.public_workstation_info(text) to app_api;

-- ----------------------------------------------------------------------------
-- 3. Device secret / lease key accessors.
--    workstation_devices is fully revoked from app_api (only non-secret
--    columns are granted), but the server must decrypt these values to sign
--    commands and session leases. Definer accessors keep the columns hidden.
-- ----------------------------------------------------------------------------
create or replace function app.get_device_secret(p_workstation_id uuid)
returns bytea
language sql stable security definer set search_path = public, app
as $$
  select secret_encrypted
    from workstation_devices
   where workstation_id = p_workstation_id and status = 'active';
$$;

create or replace function app.get_device_lease_key(p_workstation_id uuid)
returns bytea
language sql stable security definer set search_path = public, app
as $$
  select lease_key_encrypted
    from workstation_devices
   where workstation_id = p_workstation_id and status = 'active';
$$;

grant execute on function app.get_device_secret(uuid) to app_api;
grant execute on function app.get_device_lease_key(uuid) to app_api;

-- ----------------------------------------------------------------------------
-- 4. M-Pesa provider config: secret columns are revoked from app_api.
--    Read path returns base64-encoded ciphertexts (never plaintext) plus the
--    masked fields the UI needs; write path accepts ciphertexts only.
-- ----------------------------------------------------------------------------
create or replace function app.get_mpesa_config(p_tenant_id uuid)
returns jsonb
language sql stable security definer set search_path = public, app
as $$
  select jsonb_build_object(
    'environment', environment,
    'consumer_key', encode(consumer_key_encrypted, 'base64'),
    'consumer_secret', encode(consumer_secret_encrypted, 'base64'),
    'shortcode', encode(shortcode_encrypted, 'base64'),
    'passkey', encode(passkey_encrypted, 'base64'),
    'callback_url', callback_url,
    'account_reference', account_reference,
    'is_active', is_active,
    'configured_at', configured_at,
    'configured', consumer_key_encrypted is not null
              and consumer_secret_encrypted is not null
              and shortcode_encrypted is not null
              and passkey_encrypted is not null
  )
  from payment_provider_configs
 where tenant_id = p_tenant_id;
$$;

create or replace function app.save_mpesa_config(
  p_tenant_id uuid,
  p_environment text,
  p_consumer_key bytea,
  p_consumer_secret bytea,
  p_shortcode bytea,
  p_passkey bytea,
  p_callback_url text,
  p_account_reference text,
  p_is_active boolean,
  p_configured_by uuid
)
returns void
language plpgsql security definer set search_path = public, app
as $$
begin
  insert into payment_provider_configs
    (tenant_id, provider, environment, consumer_key_encrypted, consumer_secret_encrypted,
     shortcode_encrypted, passkey_encrypted, callback_url, account_reference,
     is_active, configured_at, configured_by)
  values
    (p_tenant_id, 'mpesa_daraja', p_environment, p_consumer_key, p_consumer_secret,
     p_shortcode, p_passkey, p_callback_url, p_account_reference,
     p_is_active, case when p_is_active then now() else null end, p_configured_by)
  on conflict (tenant_id) do update set
    environment = excluded.environment,
    consumer_key_encrypted = excluded.consumer_key_encrypted,
    consumer_secret_encrypted = excluded.consumer_secret_encrypted,
    shortcode_encrypted = excluded.shortcode_encrypted,
    passkey_encrypted = excluded.passkey_encrypted,
    callback_url = excluded.callback_url,
    account_reference = excluded.account_reference,
    is_active = excluded.is_active,
    configured_at = case when excluded.is_active then now() else null end,
    configured_by = excluded.configured_by,
    updated_at = now();
end;
$$;

grant execute on function app.get_mpesa_config(uuid) to app_api;
grant execute on function app.save_mpesa_config(uuid, text, bytea, bytea, bytea, bytea, text, text, boolean, uuid) to app_api;
