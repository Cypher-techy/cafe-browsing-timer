-- ============================================================================
-- Migration 022: Performance Indexes (hot paths + maintenance)
-- ============================================================================

-- Session engine: worker scans live sessions constantly
create index if not exists idx_sessions_status_expiry_live
  on browsing_sessions (status, expires_at)
  where status in ('authorized','active','paused','awaiting_payment','awaiting_cash_confirmation');

-- Command queue polling
create index if not exists idx_commands_queued
  on workstation_commands (created_at)
  where status = 'queued';

-- Notifications fan-out / SSE cursor
create index if not exists idx_notifications_cursor
  on notifications (tenant_id, created_at, id);

-- Audit browsing
create index if not exists idx_audit_tenant_action_created
  on audit_logs (tenant_id, action, created_at desc);

-- Payments reporting
create index if not exists idx_payments_tenant_created
  on payments (tenant_id, created_at desc);
create index if not exists idx_payments_tenant_status_created
  on payments (tenant_id, status, created_at desc);

-- Customer requests per workstation (kiosk polling)
create index if not exists idx_requests_ws_created
  on customer_session_requests (workstation_id, created_at desc);

-- Heartbeat pruning / offline detection
create index if not exists idx_heartbeats_received
  on workstation_heartbeats (received_at);

-- Registration tokens lookup by hash
create index if not exists idx_reg_tokens_hash
  on device_registration_tokens (token_hash);

-- Staff invitations lookup by hash
create index if not exists idx_invitations_hash
  on staff_invitations (token_hash);

-- Workstation events recent feed
create index if not exists idx_events_tenant_recent
  on workstation_events (tenant_id, created_at desc, id desc);

-- Offline detection helper: workstations needing status reconciliation
create index if not exists idx_workstations_stale
  on workstations (last_heartbeat_at)
  where deleted_at is null and status <> 'offline';

-- Statistics
analyze platform_settings, tenants, tenant_memberships, auth_users, profiles,
       business_profiles, business_settings, workstations, workstation_devices,
       customer_session_requests, browsing_sessions, payments, payment_attempts,
       receipts, notifications, audit_logs, workstation_commands,
       workstation_events, workstation_heartbeats;
