/**
 * Signed session leases.
 *
 * A lease is the agent's local authority to keep a session running when the
 * internet is down. It is HMAC-signed with a per-device lease key; the agent
 * verifies the signature and enforces expiry using a MONOTONIC clock, so a
 * customer changing the system clock cannot extend access.
 */
import { PoolClient } from 'pg';
import { decryptSecret, signLease, LeasePayload } from '@cyberdeck/security';
import { deviceCryptoKeyB64 } from './commands';

export interface IssuedLease {
  payload: LeasePayload;
  signature: string;
}

async function loadLeaseKey(client: PoolClient, workstationId: string): Promise<string> {
  // workstation_devices secret columns are revoked from app_api (020); the
  // SECURITY DEFINER accessor returns the ciphertext for server-side decrypt.
  const res = await client.query(
    `select app.get_device_lease_key($1) as k`,
    [workstationId],
  );
  if (!res.rows[0]?.k) throw new Error('device_not_registered');
  return decryptSecret(deviceCryptoKeyB64(), res.rows[0].k.toString('base64'));
}

/**
 * Create a signed lease for an authorized session and persist it on the
 * session row (so heartbeats can re-deliver it after agent restarts).
 */
export async function issueLease(
  client: PoolClient,
  session: { id: string; tenant_id: string; workstation_id: string; expires_at: Date | string },
): Promise<IssuedLease> {
  const leaseKey = await loadLeaseKey(client, session.workstation_id);
  const issuedAt = new Date().toISOString();
  const expiresAt = new Date(session.expires_at).toISOString();

  const payload: LeasePayload = {
    session_id: session.id,
    workstation_id: session.workstation_id,
    tenant_id: session.tenant_id,
    issued_at: issuedAt,
    expires_at: expiresAt,
    permissions: { browse: true },
  };
  const signature = signLease(leaseKey, payload);

  await client.query(
    `update browsing_sessions
        set lease_issued_at = $2::timestamptz, lease_expires_at = $3::timestamptz,
            lease_signature = $4
      where id = $1`,
    [session.id, issuedAt, expiresAt, signature],
  );

  return { payload, signature };
}

/** Rebuild the stored lease for delivery in heartbeats (post-reboot recovery). */
export async function getStoredLease(
  client: PoolClient,
  session: {
    id: string; tenant_id: string; workstation_id: string;
    lease_issued_at: Date | string | null; lease_expires_at: Date | string | null;
    lease_signature: string | null;
  },
): Promise<IssuedLease | null> {
  if (!session.lease_signature || !session.lease_expires_at || !session.lease_issued_at) return null;
  return {
    payload: {
      session_id: session.id,
      workstation_id: session.workstation_id,
      tenant_id: session.tenant_id,
      issued_at: new Date(session.lease_issued_at).toISOString(),
      expires_at: new Date(session.lease_expires_at).toISOString(),
      permissions: { browse: true },
    },
    signature: session.lease_signature,
  };
}
