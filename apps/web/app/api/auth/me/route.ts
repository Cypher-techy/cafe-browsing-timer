import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { getSession, getMemberships, requireTenant } from '@lib/auth';
import { getPool } from '@lib/db';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  const user = await getSession(req);
  if (!user) return json({ user: null, memberships: [] });

  const memberships = await getMemberships(user.id);

  // If a tenant is selected, return its identity + settings snapshot.
  let tenant: Record<string, unknown> | null = null;
  const tenantId = req.headers.get('x-tenant-id') || req.cookies.get('cd_tenant')?.value;
  if (tenantId && memberships.some((m) => m.tenant_id === tenantId)) {
    const { withContext } = await import('@lib/db');
    const rows = await withContext({ userId: user.id, tenantId, role: 'owner' }, (c) =>
      c.query(
        `select t.id, t.name, t.slug, t.status, t.category,
                bp.business_name, bp.currency, bp.logo_mime, bp.welcome_message,
                ts.status as subscription_status, sp.name as plan_name
           from tenants t
           left join business_profiles bp on bp.tenant_id = t.id
           left join tenant_subscriptions ts on ts.tenant_id = t.id
           left join subscription_plans sp on sp.id = ts.plan_id
          where t.id = $1`,
        [tenantId],
      ),
    );
    tenant = (rows.rows[0] as Record<string, unknown>) ?? null;
  }

  return json({
    user: {
      id: user.id,
      full_name: user.fullName,
      platform_role: user.platformRole,
    },
    memberships,
    tenant,
  });
});
