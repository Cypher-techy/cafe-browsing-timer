/**
 * Audit logging: every sensitive action is recorded append-only.
 */
import { withContext, DbContext } from './db';
import { clientIp, userAgent } from './api';
import { NextRequest } from 'next/server';

export interface AuditInput {
  tenantId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
  outcome?: 'success' | 'failure' | 'denied';
  actorUserId?: string | null;
  actorType?: 'user' | 'device' | 'system' | 'platform_admin';
  actorLabel?: string | null;
  req?: NextRequest;
}

export async function audit(input: AuditInput): Promise<void> {
  try {
    await withContext({ role: 'service', tenantId: input.tenantId ?? null }, (c) =>
      c.query(
        `select app.audit($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)`,
        [
          input.tenantId ?? null,
          input.action,
          input.entityType ?? null,
          input.entityId ?? null,
          JSON.stringify({
            ...(input.metadata ?? {}),
            ...(input.req ? { user_agent: userAgent(input.req) } : {}),
          }),
          input.outcome ?? 'success',
          input.actorUserId ?? null,
          input.actorType ?? 'user',
          input.actorLabel ?? null,
          input.req ? clientIp(input.req) : null,
        ],
      ),
    );
  } catch (err) {
    // Auditing must never break the main flow, but failures are logged loudly.
    console.error('[audit] failed to record', input.action, (err as Error).message);
  }
}
