import { getServerTenantContext } from '@lib/server';
import { listWorkstations } from '@services/workstation-service';
import { WorkstationGrid } from '@features/workstations/WorkstationGrid';

export const dynamic = 'force-dynamic';

export default async function WorkstationsPage() {
  const ctx = await getServerTenantContext({ permission: 'view_workstations' });
  const items = await listWorkstations(ctx);
  return (
    <WorkstationGrid
      items={items as any[]}
      role={ctx.role}
      permissions={ctx.permissions}
    />
  );
}
