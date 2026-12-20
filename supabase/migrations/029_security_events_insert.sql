-- ============================================================================
-- Migration 029: allow appending security events.
--
-- security_events only had a SELECT policy, so any server-side security
-- recording (e.g. M-Pesa amount-mismatch → critical event) failed RLS with
-- "new row violates row-level security policy". The table is append-only:
-- there are no UPDATE/DELETE policies, so insert is granted to all application
-- contexts while mutation stays impossible.
-- ============================================================================

drop policy if exists security_events_insert on security_events;
create policy security_events_insert on security_events
  for insert with check (true);
