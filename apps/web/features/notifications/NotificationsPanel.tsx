'use client';
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck, Inbox } from 'lucide-react';
import { api, ApiError } from '@lib/client';
import { Badge, Button, Toast, timeAgo, EmptyState } from '@components/ui';

interface N {
  id: string;
  type: string;
  title: string;
  body: string;
  severity: string;
  entity_type: string | null;
  entity_id: string | null;
  created_at: string;
  read_at: string | null;
}

const severityTone: Record<string, 'cyan' | 'green' | 'amber' | 'red' | 'grey'> = {
  info: 'cyan', success: 'green', warning: 'amber', critical: 'red',
};

export function NotificationsPanel({ items, unread, tenantId }: { items: N[]; unread: number; tenantId: string }) {
  const router = useRouter();
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  async function read(id: string) {
    try {
      await api('/api/notifications', { body: { notification_id: id } });
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Failed', tone: 'error' });
    }
  }

  async function readAll() {
    try {
      await api('/api/notifications', { body: { all: true } });
      setToast({ msg: 'All marked as read', tone: 'success' });
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Failed', tone: 'error' });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-white">Notifications</h1>
          <p className="text-xs text-slate-500">{unread} unread</p>
        </div>
        <Button variant="secondary" onClick={readAll} disabled={unread === 0}>
          <CheckCheck className="h-4 w-4" /> Mark all read
        </Button>
      </div>

      {items.length === 0 ? (
        <div className="panel">
          <EmptyState icon={<Bell className="h-8 w-8" />} title="No notifications"
            subtitle="Requests, payments and workstation alerts appear here." />
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((n) => (
            <li
              key={n.id}
              className={`panel flex items-start gap-3 px-4 py-3 ${n.read_at ? 'opacity-60' : ''}`}
            >
              <Badge tone={severityTone[n.severity] ?? 'grey'}>{n.type.replace(/_/g, ' ')}</Badge>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-200">{n.title}</div>
                <div className="text-xs text-slate-500">{n.body}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-xs text-slate-600">{timeAgo(n.created_at)}</span>
                {!n.read_at && (
                  <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => read(n.id)}>
                    Mark read
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}
