import { redirect } from 'next/navigation';
import { getServerSession, getServerTenantContext } from '@lib/server';
import { Shell } from '@components/shell/Shell';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession();
  if (!session) redirect('/login');

  let ctx = null;
  try {
    ctx = await getServerTenantContext();
  } catch {
    ctx = null;
  }

  // Platform admins without a tenant membership land on /admin.
  if (!ctx && session.platformRole === 'platform_super_admin') redirect('/admin');
  if (!ctx) redirect('/login?tenant=required');

  return (
    <Shell
      user={{ id: session.id, full_name: session.fullName, platform_role: session.platformRole }}
      tenant={{
        id: ctx.tenantId,
        role: ctx.role,
        permissions: ctx.permissions,
      }}
    >
      {children}
    </Shell>
  );
}
