-- ============================================================================
-- Migration 024: Credential lookup by id (for authenticated password change)
-- auth_users is fully revoked from app_api; privileged reads go through
-- SECURITY DEFINER functions only.
-- ============================================================================

create or replace function app.user_credentials_by_id(p_user_id uuid)
returns table (user_id uuid, email text, password_hash text, password_salt text, status text)
language sql
stable
security definer
set search_path = public, app
as $$
  select id, email, password_hash, password_salt, status
    from auth_users where id = p_user_id;
$$;

-- Profile update helper (self-service name/phone change) - keeps profiles
-- write path consistent even when column policy semantics change later.
create or replace function app.update_my_profile(
  p_user_id uuid,
  p_full_name text default null,
  p_phone text default null
)
returns void
language plpgsql
security definer
set search_path = public, app
as $$
begin
  if current_setting('app.user_id', true) is distinct from p_user_id::text then
    raise exception 'not authorized';
  end if;
  update profiles
     set full_name = coalesce(p_full_name, full_name),
         phone = coalesce(p_phone, phone)
   where id = p_user_id;
end;
$$;
