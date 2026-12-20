import { getServerTenantContext } from '@lib/server';
import { listNotifications, markRead, markAllRead } from '@services/notification-service';
import { NotificationsPanel } from '@features/notifications/NotificationsPanel';

export const dynamic = 'force-dynamic';

export default async function NotificationsPage() {
  const ctx = await getServerTenantContext();
  const data = await listNotifications(ctx, { limit: 100 });
  return (
    <NotificationsPanel
      items={data.items as any[]}
      unread={data.unread}
      tenantId={ctx.tenantId}
    />
  );
}
