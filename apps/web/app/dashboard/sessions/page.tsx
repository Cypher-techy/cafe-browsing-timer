import { getServerTenantContext } from '@lib/server';
import { listSessions } from '@services/session-service';
import { SessionsPanel } from '@features/sessions/SessionsPanel';

export const dynamic = 'force-dynamic';

export default async function SessionsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const ctx = await getServerTenantContext({ permission: 'view_workstations' });
  const items = await listSessions(ctx, { status: sp.status, limit: 100 });
  return <SessionsPanel items={items as any[]} role={ctx.role} permissions={ctx.permissions} />;
}
