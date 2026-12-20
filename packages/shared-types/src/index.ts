/**
 * @cyberdeck/shared-types
 * Protocol and domain types shared between the web backend, documentation
 * and (as a specification) the workstation agents.
 */

// --- Agent protocol ---------------------------------------------------------
export type CommandTypeName =
  | 'LOCK' | 'UNLOCK' | 'START_SESSION' | 'PAUSE_SESSION' | 'RESUME_SESSION'
  | 'EXTEND_SESSION' | 'TERMINATE_SESSION' | 'ENTER_MAINTENANCE'
  | 'EXIT_MAINTENANCE' | 'SYNC_STATE' | 'UPDATE_CONFIGURATION';

export type CommandStatus = 'queued' | 'delivered' | 'acknowledged' | 'failed' | 'expired' | 'cancelled';

export interface AgentCommand {
  id: string;
  workstation_id: string;
  tenant_id: string;
  command_type: CommandTypeName;
  payload: Record<string, unknown>;
  seq: number;
  signature: string;
  created_at: string;
  expires_at: string;
}

export interface SessionLease {
  session_id: string;
  workstation_id: string;
  tenant_id: string;
  issued_at: string;
  expires_at: string;
  permissions?: Record<string, unknown>;
  signature: string;
}

export interface HeartbeatRequest {
  agent_version: string;
  operating_system: string;
  os_version?: string;
  hostname?: string;
  health?: Record<string, unknown>;
  local_state: 'locked' | 'unlocked' | 'session';
  session_id?: string | null;
  session_status?: string | null;
  remaining_seconds?: number | null;
  queued_events?: AgentEvent[];
}

export interface HeartbeatResponse {
  status: 'ok' | 'reauth_required' | 'revoked';
  server_time: string;
  heartbeat_interval_seconds: number;
  commands?: AgentCommand[];
  lease?: SessionLease | null;
  reconciliation?: {
    should_be_locked: boolean;
    reason?: string;
  };
}

export interface AgentEvent {
  event_type: string;
  severity?: 'info' | 'warning' | 'critical';
  message: string;
  payload?: Record<string, unknown>;
  occurred_at?: string;
}

export interface DeviceRegistrationRequest {
  token: string;
  hostname: string;
  operating_system: 'windows' | 'linux' | 'macos' | 'other';
  os_version?: string;
  agent_version: string;
}

export interface DeviceRegistrationResponse {
  device_id: string;
  device_public_id: string;
  device_secret: string;   // shown ONCE - stored in agent credential file
  lease_key: string;       // shown ONCE - used to verify session leases
  workstation_id: string;
  workstation_code: string;
  tenant_id: string;
  server_time: string;
  heartbeat_interval_seconds: number;
}

// --- Domain enums -----------------------------------------------------------
export type SessionStatus =
  | 'pending' | 'awaiting_payment' | 'awaiting_cash_confirmation'
  | 'authorized' | 'active' | 'paused' | 'expired' | 'terminated' | 'cancelled';

export type WorkstationStatus = 'available' | 'occupied' | 'locked' | 'offline' | 'maintenance';

export type RequestStatus =
  | 'awaiting_payment' | 'awaiting_cash_confirmation' | 'mpesa_pending'
  | 'approved' | 'rejected' | 'cancelled' | 'expired' | 'failed';

export type PaymentStatus = 'pending' | 'successful' | 'failed' | 'cancelled' | 'refunded' | 'reversed';

export type TenantRole = 'owner' | 'attendant' | 'platform_super_admin';

export interface AttendantPermissions {
  view_workstations: boolean;
  register_requests: boolean;
  approve_cash: boolean;
  start_sessions: boolean;
  extend_sessions: boolean;
  terminate_sessions: boolean;
  lock_workstations: boolean;
  unlock_workstations: boolean;
  print_receipts: boolean;
  view_transactions: boolean;
  view_reports: boolean;
  request_maintenance: boolean;
}

export const DEFAULT_ATTENDANT_PERMISSIONS: AttendantPermissions = {
  view_workstations: true,
  register_requests: true,
  approve_cash: true,
  start_sessions: true,
  extend_sessions: true,
  terminate_sessions: false,
  lock_workstations: true,
  unlock_workstations: false,
  print_receipts: true,
  view_transactions: true,
  view_reports: false,
  request_maintenance: true,
};
