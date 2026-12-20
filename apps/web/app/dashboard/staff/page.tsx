import { getServerTenantContext } from '@lib/server';
import { listStaff } from '@services/staff-service';
import { StaffPanel } from '@features/staff/StaffPanel';

export const dynamic = 'force-dynamic';

export default async function StaffPage() {
  const ctx = await getServerTenantContext();
  if (ctx.role !== 'owner') {
    return <div className="panel p-6 text-sm text-slate-400">Staff management is restricted to the owner.</div>;
  }
  const items = await listStaff(ctx);
  return <StaffPanel items={items as any[]} />;
}
