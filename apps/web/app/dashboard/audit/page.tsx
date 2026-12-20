import { getServerTenantContext } from '@lib/server';
import { withContext } from '@lib/db';
import { Badge, Table, timeAgo, EmptyState } from '@components/ui';
import { ShieldCheck } from 'lucide-react';

export const dynamic = 'force-dynamic';

/** Append-only audit trail (owner only). */
export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string }> }) {
  const sp = await searchParams;
  const ctx = await getServerTenantContext();
  if (ctx.role !== 'owner') {
    return <div className="panel p-6 text-sm text-slate-400">Audit logs are restricted to the owner.</div>;
  }

  const rows = await withContext(ctx.db, (c) =>
    c.query(
      `select a.id, a.action, a.entity_type, a.entity_id, a.outcome, a.metadata,
              a.ip_address, a.created_at, p.full_name as actor_name, a.actor_type
         from audit_logs a
         left join profiles p on p.id = a.actor_user_id
        where a.tenant_id = $1
        order by a.created_at desc
        limit 300`,
      [ctx.tenantId],
    ),
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-white">Audit logs</h1>
        <p className="text-xs text-slate-500">
          Append-only record of sensitive actions · {rows.rowCount} entries shown (latest 300)
        </p>
      </div>

      {rows.rows.length === 0 ? (
        <div className="panel"><EmptyState icon={<ShieldCheck className="h-8 w-8" />} title="No audit entries yet" /></div>
      ) : (
        <Table>
          <thead className="bg-slate-900/60">
            <tr>
              <th className="th">When</th>
              <th className="th">Actor</th>
              <th className="th">Action</th>
              <th className="th">Entity</th>
              <th className="th">Outcome</th>
              <th className="th">Details</th>
              <th className="th">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {rows.rows.map((r: any) => (
              <tr key={r.id} className="hover:bg-slate-800/30">
                <td className="td whitespace-nowrap text-xs text-slate-500">{timeAgo(r.created_at)}</td>
                <td className="td text-slate-300">
                  {r.actor_name ?? r.actor_type}
                </td>
                <td className="td font-mono text-xs text-cyan-300">{r.action}</td>
                <td className="td text-xs text-slate-400">
                  {r.entity_type}{r.entity_id ? ` · ${String(r.entity_id).slice(0, 8)}` : ''}
                </td>
                <td className="td">
                  <Badge tone={r.outcome === 'success' ? 'green' : r.outcome === 'denied' ? 'amber' : 'red'}>
                    {r.outcome}
                  </Badge>
                </td>
                <td className="td max-w-64 truncate font-mono text-[11px] text-slate-500">
                  {JSON.stringify(r.metadata)}
                </td>
                <td className="td text-xs text-slate-600">{r.ip_address ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
