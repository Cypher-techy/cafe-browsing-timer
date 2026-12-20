-- ============================================================================
-- Migration 026: Staff directory helper (auth_users is revoked from app_api;
-- email display for owner staff management goes through this definer fn).
-- ============================================================================

create or replace function app.staff_directory(p_tenant_id uuid)
returns table (
  membership_id uuid,
  user_id uuid,
  role text,
  status text,
  permissions jsonb,
  created_at timestamptz,
  full_name text,
  email text,
  last_login_at timestamptz,
  actions_30d bigint
)
language plpgsql
stable
security definer
set search_path = public, app
as $$
begin
  if p_tenant_id is distinct from app.current_tenant_id()
     and app.current_role_name() <> 'service' then
    raise exception 'not authorized';
  end if;

  return query
    select m.id, m.user_id, m.role, m.status, m.permissions, m.created_at,
           p.full_name, u.email, u.last_login_at,
           (select count(*) from audit_logs a
             where a.actor_user_id = m.user_id and a.tenant_id = m.tenant_id
               and a.created_at > now() - interval '30 days')
      from tenant_memberships m
      join profiles p on p.id = m.user_id
      join auth_users u on u.id = m.user_id
     where m.tenant_id = p_tenant_id
     order by m.role, p.full_name;
end;
$$;

create or replace function app.get_user_email(p_user_id uuid)
returns text
language sql stable security definer set search_path = public, app
as $$ select email from auth_users where id = p_user_id $$;
