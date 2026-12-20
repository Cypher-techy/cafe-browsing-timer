import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { withContext } from '@lib/db';

export const dynamic = 'force-dynamic';

/** Audit log viewer (owner only - attendants never see audit trails). */
export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req);
  if (ctx.role !== 'owner') return json({ error: 'owner_only' }, 403);

  const sp = new URL(req.url).searchParams;
  const params: unknown[] = [ctx.tenantId];
  let where = 'a.tenant_id = $1';
  if (sp.get('action')) {
    params.push(sp.get('action'));
    where += ` and a.action = $${params.length}`;
  }
  if (sp.get('from')) {
    params.push(sp.get('from'));
    where += ` and a.created_at >= $${params.length}`;
  }
  params.push(Math.min(parseInt(sp.get('limit') ?? '100', 10), 500));

  const rows = await withContext(ctx.db, (c) =>
    c.query(
      `select a.id, a.action, a.entity_type, a.entity_id, a.outcome, a.metadata,
              a.actor_user_id, a.actor_label, a.ip_address, a.created_at,
              p.full_name as actor_name
         from audit_logs a
         left join profiles p on p.id = a.actor_user_id
        where ${where}
        order by a.created_at desc
        limit $${params.length}`,
      params,
    ),
  );
  return json({ items: rows.rows });
});
