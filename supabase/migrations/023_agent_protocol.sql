-- ============================================================================
-- Migration 023: Agent protocol + session validation SECURITY DEFINER fns
-- These close the loops that require privileged access:
--   * device registration / authentication (auth_users & device secrets are
--     not directly readable by app_api)
--   * command claim + acknowledgement (atomic queue semantics)
--   * M-Pesa checkout resolution for the public callback endpoint
--   * session validity + platform role checks
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Device registration: exchange a one-time claim token for device credentials.
-- The caller (API) generates the secret/lease material and passes hashes plus
-- encrypted copies; plaintext never persists server-side outside encryption.
-- ----------------------------------------------------------------------------
create or replace function app.register_device(
  p_token text,
  p_public_id text,
  p_secret_hash text,
  p_secret_encrypted bytea,
  p_lease_hash text,
  p_lease_key_encrypted bytea,
  p_hostname text,
  p_os text,
  p_os_version text,
  p_agent_version text,
  p_ip text
)
returns table (tenant_id uuid, workstation_id uuid, workstation_code text, heartbeat_interval integer)
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_tok record;
  v_code text;
  v_interval integer;
begin
  select * into v_tok
    from device_registration_tokens
   where token_hash = encode(digest(p_token, 'sha256'), 'hex')
     and used_at is null
     and expires_at > now()
   for update;

  if not found then
    raise exception 'invalid_or_expired_token';
  end if;

  select code into v_code from workstations where id = v_tok.workstation_id;
  select heartbeat_interval_seconds into v_interval
    from business_settings where business_settings.tenant_id = v_tok.tenant_id;

  -- replace any revoked device row for this workstation; keep one row per ws
  delete from workstation_devices where workstation_devices.workstation_id = v_tok.workstation_id;

  insert into workstation_devices (
    tenant_id, workstation_id, device_public_id, secret_hash, secret_encrypted,
    lease_key_hash, lease_key_encrypted, status, agent_os, agent_version,
    hostname, ip_address, registered_at, last_seen_at, secret_rotated_at
  ) values (
    v_tok.tenant_id, v_tok.workstation_id, p_public_id, p_secret_hash, p_secret_encrypted,
    p_lease_hash, p_lease_key_encrypted, 'active', p_os, p_agent_version,
    p_hostname, p_ip, now(), now(), now()
  );

  update device_registration_tokens set used_at = now() where id = v_tok.id;

  update workstations
     set agent_version = p_agent_version,
         os_version = coalesce(p_os_version, os_version),
         last_heartbeat_at = now()
   where id = v_tok.workstation_id;

  insert into workstation_events (tenant_id, workstation_id, event_type, severity, message, payload)
  values (v_tok.tenant_id, v_tok.workstation_id, 'device_registered', 'info',
          'Workstation agent registered', jsonb_build_object('hostname', p_hostname, 'agent_version', p_agent_version));

  return query select v_tok.tenant_id, v_tok.workstation_id, v_code, coalesce(v_interval, 20);
end;
$$;

-- ----------------------------------------------------------------------------
-- Device authentication: constant-time-ish hash comparison. Returns nothing
-- when the secret is wrong or the device was revoked.
-- ----------------------------------------------------------------------------
create or replace function app.authenticate_device(
  p_public_id text,
  p_secret text
)
returns table (device_id uuid, tenant_id uuid, workstation_id uuid, status text, agent_version text)
language sql
stable
security definer
set search_path = public, app
as $$
  select d.id, d.tenant_id, d.workstation_id, d.status, d.agent_version
    from workstation_devices d
   where d.device_public_id = p_public_id
     and d.secret_hash = encode(digest(p_secret, 'sha256'), 'hex')
     and d.status = 'active';
$$;

-- ----------------------------------------------------------------------------
-- Claim pending commands for the calling device (context: role=device).
-- Marks them 'delivered' (fetched by the agent - not yet executed).
-- ----------------------------------------------------------------------------
create or replace function app.claim_pending_commands(p_limit integer default 20)
returns setof workstation_commands
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_ws uuid := app.current_workstation_id();
  v_tenant uuid := app.current_tenant_id();
begin
  if app.current_role_name() <> 'device' or v_ws is null then
    raise exception 'device_context_required';
  end if;

  return query
    update workstation_commands c
       set status = 'delivered',
           delivered_at = now(),
           attempt_count = c.attempt_count + 1,
           last_attempt_at = now()
     where c.workstation_id = v_ws
       and c.tenant_id = v_tenant
       and c.status = 'queued'
       and c.expires_at > now()
       and c.id in (
         select id from workstation_commands
          where workstation_id = v_ws and status = 'queued' and expires_at > now()
          order by created_at
          limit greatest(p_limit, 1)
          for update skip locked
       )
     returning c.*;
end;
$$;

-- ----------------------------------------------------------------------------
-- Acknowledge a command executed by the agent. Idempotent: re-acking an
-- already acknowledged command returns its current status.
-- ----------------------------------------------------------------------------
create or replace function app.ack_command(
  p_command_id uuid,
  p_ok boolean,
  p_error text default null,
  p_payload jsonb default '{}'::jsonb
)
returns table (command_id uuid, status text, acknowledged_at timestamptz)
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_ws uuid := app.current_workstation_id();
  v_status text;
  v_ack timestamptz;
begin
  if app.current_role_name() <> 'device' or v_ws is null then
    raise exception 'device_context_required';
  end if;

  update workstation_commands
     set status = case when p_ok then 'acknowledged' else 'failed' end,
         acknowledged_at = case when p_ok then now() else workstation_commands.acknowledged_at end,
         ack_payload = case when p_ok then p_payload else ack_payload end,
         error_message = case when p_ok then null else coalesce(p_error, 'agent_reported_failure') end
   where workstation_commands.id = p_command_id
     and workstation_commands.workstation_id = v_ws
     and workstation_commands.status in ('queued','delivered')
     and (workstation_commands.expires_at > now() or workstation_commands.status = 'delivered')
   returning workstation_commands.status, workstation_commands.acknowledged_at
     into v_status, v_ack;

  if v_status is null then
    -- idempotent replay: show current state
    select c.status, c.acknowledged_at into v_status, v_ack
      from workstation_commands c
     where c.id = p_command_id and c.workstation_id = v_ws;
    if v_status is null then
      raise exception 'command_not_found';
    end if;
  end if;

  return query select p_command_id, v_status, v_ack;
end;
$$;

-- ----------------------------------------------------------------------------
-- M-Pesa callback resolution (public callback role has no tenant context).
-- ----------------------------------------------------------------------------
create or replace function app.find_payment_by_checkout(p_checkout_id text)
returns table (payment_id uuid, tenant_id uuid, amount numeric, status text,
               request_id uuid, workstation_id uuid, session_id uuid)
language sql
stable
security definer
set search_path = public, app
as $$
  select p.id, p.tenant_id, p.amount, p.status, p.request_id, p.workstation_id, p.session_id
    from payments p
   where p.mpesa_checkout_id = p_checkout_id
   order by p.created_at desc
   limit 1;
$$;

-- ----------------------------------------------------------------------------
-- Session validity for cookie auth: the token must predate the most recent
-- password change and the account must be active/unlocked.
-- ----------------------------------------------------------------------------
create or replace function app.session_valid(p_user_id uuid, p_token_iat bigint)
returns boolean
language sql
stable
security definer
set search_path = public, app
as $$
  select exists (
    select 1 from auth_users a
     where a.id = p_user_id
       and a.status = 'active'
       and (a.locked_until is null or a.locked_until < now())
       and extract(epoch from a.password_changed_at)::bigint <= coalesce(p_token_iat, 0)
  );
$$;

create or replace function app.get_platform_role(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public, app
as $$
  select pa.role from platform_admins pa
   where pa.user_id = p_user_id and pa.active;
$$;

-- ----------------------------------------------------------------------------
-- Reconcile workstation status after a heartbeat (device context).
-- Status is platform-derived: offline -> (live session ? occupied :
-- local locked ? locked : available).
-- ----------------------------------------------------------------------------
create or replace function app.apply_heartbeat(
  p_agent_version text,
  p_os text,
  p_os_version text,
  p_hostname text,
  p_health jsonb,
  p_local_state text,
  p_session_id uuid,
  p_session_status text,
  p_remaining_seconds integer,
  p_remote_address text
)
returns jsonb
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_ws uuid := app.current_workstation_id();
  v_tenant uuid := app.current_tenant_id();
  v_device uuid;
  v_prev_status text;
  v_new_status text;
  v_live_session record;
  v_settings record;
  v_events text[] := array[]::text[];
begin
  if app.current_role_name() <> 'device' or v_ws is null then
    raise exception 'device_context_required';
  end if;

  select id, status into v_device, v_prev_status
    from workstation_devices where workstation_id = v_ws;

  select * into v_live_session
    from browsing_sessions
   where workstation_id = v_ws
     and status in ('authorized','active','paused')
   limit 1;

  select * into v_settings from business_settings where tenant_id = v_tenant;

  -- Determine platform status
  if v_prev_status = 'maintenance' then
    v_new_status := 'maintenance';
  elsif v_live_session.id is not null then
    v_new_status := 'occupied';
  elsif p_local_state = 'locked' then
    v_new_status := 'locked';
  else
    v_new_status := 'available';
  end if;

  insert into workstation_heartbeats (
    tenant_id, workstation_id, device_id, agent_version, operating_system,
    health, session_id, session_status, remaining_seconds, remote_address
  ) values (
    v_tenant, v_ws, v_device, p_agent_version, p_os,
    coalesce(p_health, '{}'::jsonb), p_session_id, p_session_status,
    p_remaining_seconds, p_remote_address
  );

  update workstation_devices
     set last_seen_at = now(),
         agent_version = coalesce(p_agent_version, agent_version),
         agent_os = coalesce(p_os, agent_os),
         hostname = coalesce(p_hostname, hostname),
         ip_address = coalesce(p_remote_address, ip_address)
   where id = v_device;

  update workstations
     set last_heartbeat_at = now(),
         agent_version = coalesce(p_agent_version, agent_version),
         os_version = coalesce(p_os_version, os_version),
         status = v_new_status
   where id = v_ws
     and (status <> v_new_status or last_heartbeat_at is null
          or last_heartbeat_at < now() - make_interval(secs => coalesce(v_settings.offline_threshold_seconds, 75)));

  if v_prev_status = 'offline' then
    insert into workstation_events (tenant_id, workstation_id, event_type, severity, message, payload)
    values (v_tenant, v_ws, 'workstation_online', 'info', 'Workstation reconnected',
            jsonb_build_object('previous_status', v_prev_status, 'status', v_new_status));
  end if;

  return jsonb_build_object(
    'status', v_new_status,
    'previous_status', v_prev_status,
    'heartbeat_interval_seconds', coalesce(v_settings.heartbeat_interval_seconds, 20),
    'offline_threshold_seconds', coalesce(v_settings.offline_threshold_seconds, 75),
    'live_session_id', v_live_session.id,
    'live_session_status', v_live_session.status,
    'live_lease_expires_at', v_live_session.lease_expires_at,
    'live_lease_signature', v_live_session.lease_signature,
    'live_session_started_at', v_live_session.started_at
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- Mark stale workstations offline (service context, one tenant at a time).
-- ----------------------------------------------------------------------------
create or replace function app.mark_stale_workstations_offline()
returns integer
language plpgsql
security definer
set search_path = public, app
as $$
declare
  v_tenant uuid := app.current_tenant_id();
  v_threshold interval;
  v_count integer := 0;
  r record;
begin
  if app.current_role_name() <> 'service' or v_tenant is null then
    raise exception 'service_context_required';
  end if;

  select make_interval(secs => coalesce(offline_threshold_seconds, 75)) into v_threshold
    from business_settings where tenant_id = v_tenant;

  for r in
    select id from workstations
     where tenant_id = v_tenant
       and deleted_at is null
       and status <> 'offline'
       and status <> 'maintenance'
       and (last_heartbeat_at is null or last_heartbeat_at < now() - v_threshold)
     for update
  loop
    update workstations set status = 'offline' where id = r.id;
    insert into workstation_events (tenant_id, workstation_id, event_type, severity, message)
    values (v_tenant, r.id, 'workstation_offline', 'warning', 'Workstation offline (heartbeat lost)');
    insert into notifications (tenant_id, type, title, body, severity, entity_type, entity_id, target_roles)
    values (v_tenant, 'workstation_offline', 'Workstation offline',
            'A workstation stopped sending heartbeats.', 'warning', 'workstation', r.id::text,
            '{owner,attendant}');
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;
