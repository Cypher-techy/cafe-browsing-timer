/**
 * Staff management: list/update attendants, view activity (audit-backed).
 * Email/last-login display comes from the SECURITY DEFINER staff directory
 * (auth_users is never readable by the app role).
 */
import { withContext, NotFoundError, ForbiddenError, ConflictError } from '@lib/db';
import { audit } from '@lib/audit';
import { publishTenant } from '@lib/events';
import type { TenantContext } from '@lib/auth';

export async function listStaff(ctx: TenantContext) {
  return withContext(ctx.db, (c) =>
    c.query('select * from app.staff_directory($1)', [ctx.tenantId]).then((r) => r.rows),
  );
}

export async function updateStaff(
  ctx: TenantContext,
  membershipId: string,
  input: { status?: 'active' | 'suspended' | 'deactivated'; permissions?: Record<string, boolean> },
) {
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');

  const row = await withContext(ctx.db, async (c) => {
    const m = await c.query(
      `select * from tenant_memberships where id = $1 and tenant_id = $2 for update`,
      [membershipId, ctx.tenantId],
    );
    if (!m.rowCount) throw new NotFoundError('membership_not_found');
    const membership = m.rows[0];
    if (membership.role === 'owner') {
      throw new ConflictError('cannot_modify_owner');
    }
    const res = await c.query(
      `update tenant_memberships
          set status = coalesce($3, status),
              permissions = coalesce($4::jsonb, permissions)
        where id = $1 and tenant_id = $2
        returning id, role, status, permissions`,
      [membershipId, ctx.tenantId, input.status ?? null,
       input.permissions ? JSON.stringify(input.permissions) : null],
    );
    return res.rows[0];
  });

  await audit({
    tenantId: ctx.tenantId, action: 'staff.update', entityType: 'membership',
    entityId: membershipId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { status: input.status ?? null, permissions: input.permissions ?? null },
  });
  publishTenant(ctx.tenantId, 'dashboard', { kind: 'staff_updated' });
  return row;
}

export async function staffActivity(ctx: TenantContext, userId: string, limit = 50) {
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');
  return withContext(ctx.db, (c) =>
    c.query(
      `select a.action, a.entity_type, a.entity_id, a.outcome, a.metadata,
              a.created_at, a.ip_address
         from audit_logs a
        where a.tenant_id = $1 and a.actor_user_id = $2
        order by a.created_at desc limit $3`,
      [ctx.tenantId, userId, Math.min(limit, 200)],
    ).then((r) => r.rows),
  );
}
