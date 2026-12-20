-- ============================================================================
-- Migration 028: allow the device role to activate its own session on ack.
--
-- When an agent acknowledges START_SESSION, the server flips the session from
-- 'authorized' to 'active' inside the device-context transaction. The original
-- sessions_update policy only allowed owner/attendant/service, so RLS silently
-- matched zero rows and the workstation never became 'occupied'.
--
-- The device may only ever touch sessions bound to ITS OWN workstation.
-- ============================================================================

drop policy if exists sessions_update on browsing_sessions;
create policy sessions_update on browsing_sessions
  for update using (
    (tenant_id = app.current_tenant_id()
     and app.current_role_name() in ('owner','attendant','service'))
    or (app.current_role_name() = 'device'
        and workstation_id = app.current_workstation_id())
  )
  with check (
    tenant_id = app.current_tenant_id()
  );
