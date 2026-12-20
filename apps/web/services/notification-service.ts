/**
 * Notification service: list, mark read, preferences.
 * Notifications are tenant-scoped by RLS; a payment notification is never
 * treated as proof of payment (see docs/security.md).
 */
import { withContext, NotFoundError } from '@lib/db';
import type { TenantContext } from '@lib/auth';

export async function listNotifications(ctx: TenantContext, opts: { unread_only?: boolean; limit?: number } = {}) {
  return withContext(ctx.db, async (c) => {
    const params: unknown[] = [ctx.tenantId];
    let where = 'tenant_id = $1';
    if (opts.unread_only) where += ' and read_at is null';
    params.push(Math.min(opts.limit ?? 50, 200));
    const res = await c.query(
      `select * from notifications where ${where}
        order by created_at desc limit $${params.length}`,
      params,
    );
    const unread = await c.query(
      `select count(*)::int as n from notifications where tenant_id = $1 and read_at is null`,
      [ctx.tenantId],
    );
    return { items: res.rows, unread: unread.rows[0].n };
  });
}

export async function markRead(ctx: TenantContext, notificationId: string) {
  return withContext(ctx.db, async (c) => {
    const res = await c.query(
      `update notifications set read_at = now()
        where id = $1 and tenant_id = $2 and read_at is null
        returning id`,
      [notificationId, ctx.tenantId],
    );
    if (!res.rowCount) {
      const exists = await c.query(
        `select 1 from notifications where id = $1 and tenant_id = $2`,
        [notificationId, ctx.tenantId],
      );
      if (!exists.rowCount) throw new NotFoundError('notification_not_found');
    }
    return { id: notificationId };
  });
}

export async function markAllRead(ctx: TenantContext) {
  return withContext(ctx.db, async (c) => {
    const res = await c.query(
      `update notifications set read_at = now() where tenant_id = $1 and read_at is null`,
      [ctx.tenantId],
    );
    return { updated: res.rowCount ?? 0 };
  });
}

export async function getPreferences(ctx: TenantContext) {
  const rows = await withContext(ctx.db, (c) =>
    c.query('select notification_preferences from profiles where id = $1', [ctx.user.id]),
  );
  return rows.rows[0]?.notification_preferences ?? {};
}

export async function updatePreferences(ctx: TenantContext, prefs: Record<string, boolean>) {
  const allowed = [
    'in_app', 'new_request', 'cash_approval', 'mpesa_events', 'session_events',
    'workstation_events', 'security_alerts',
  ];
  const clean: Record<string, boolean> = {};
  for (const k of allowed) if (typeof prefs[k] === 'boolean') clean[k] = prefs[k];
  await withContext(ctx.db, (c) =>
    c.query(
      `update profiles set notification_preferences = notification_preferences || $2::jsonb
        where id = $1`,
      [ctx.user.id, JSON.stringify(clean)],
    ),
  );
  return clean;
}
