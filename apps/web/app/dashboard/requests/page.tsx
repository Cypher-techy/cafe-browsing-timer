import { getServerTenantContext } from '@lib/server';
import { listRequests } from '@services/request-service';
import { RequestsPanel } from '@features/requests/RequestsPanel';

export const dynamic = 'force-dynamic';

export default async function RequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await getServerTenantContext({ permission: 'register_requests' });
  const items = await listRequests(ctx, { status: sp.status, limit: 100 });
  return (
    <RequestsPanel
      items={items as any[]}
      role={ctx.role}
      permissions={ctx.permissions}
    />
  );
}
