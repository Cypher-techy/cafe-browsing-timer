'use client';
/**
 * Staff management: invite attendants, set permission flags, suspend/reactivate.
 * Attendants can never escalate privileges - permission flags are enforced
 * by the backend on every request.
 */
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { UserPlus, Shield, Copy, CheckCircle2, Activity } from 'lucide-react';
import { api, ApiError } from '@lib/client';
import {
  Badge, Button, Input, Field, Modal, Toast, Table, timeAgo, CopyButton,
} from '@components/ui';

interface Member {
  membership_id: string;
  user_id: string;
  role: 'owner' | 'attendant';
  status: string;
  permissions: Record<string, boolean>;
  created_at: string;
  full_name: string;
  email: string;
  last_login_at: string | null;
  actions_30d: number;
}

const PERMISSION_LABELS: Record<string, string> = {
  view_workstations: 'View workstations',
  register_requests: 'Handle requests',
  approve_cash: 'Approve cash',
  start_sessions: 'Start sessions',
  extend_sessions: 'Extend sessions',
  terminate_sessions: 'Terminate sessions',
  lock_workstations: 'Lock machines',
  unlock_workstations: 'Unlock machines',
  print_receipts: 'Print receipts',
  view_transactions: 'View transactions',
  view_reports: 'View reports',
  request_maintenance: 'Request maintenance',
};

export function StaffPanel({ items }: { items: Member[] }) {
  const router = useRouter();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invite, setInvite] = useState({ email: '', full_name: '' });
  const [inviteResult, setInviteResult] = useState<{ token: string; expires_at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);
  const [permFor, setPermFor] = useState<Member | null>(null);

  async function sendInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api<{ token: string; expires_at: string }>('/api/auth/invite', { body: invite });
      setInviteResult(res);
      setInviteOpen(false);
      setInvite({ email: '', full_name: '' });
      router.refresh();
    } catch (err) {
      setToast({
        msg: err instanceof ApiError
          ? (err.message === 'already_a_member' ? 'That person is already on the team.'
            : err.message === 'invitation_already_exists' ? 'An invitation is already pending for that email.'
            : err.message)
          : 'Invite failed',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(m: Member, status: string) {
    try {
      await api(`/api/staff/${m.membership_id}`, { body: { status } });
      setToast({ msg: `Staff member ${status}`, tone: 'success' });
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Failed', tone: 'error' });
    }
  }

  async function savePerms() {
    if (!permFor) return;
    try {
      await api(`/api/staff/${permFor.membership_id}`, {
        body: { permissions: permFor.permissions },
      });
      setToast({ msg: 'Permissions updated', tone: 'success' });
      setPermFor(null);
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Failed', tone: 'error' });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-white">Staff</h1>
          <p className="text-xs text-slate-500">{items.length} team members</p>
        </div>
        <Button variant="primary" onClick={() => setInviteOpen(true)}>
          <UserPlus className="h-4 w-4" /> Invite attendant
        </Button>
      </div>

      <Table>
        <thead className="bg-slate-900/60">
          <tr>
            <th className="th">Name</th>
            <th className="th">Email</th>
            <th className="th">Role</th>
            <th className="th">Status</th>
            <th className="th">Last login</th>
            <th className="th">Actions (30d)</th>
            <th className="th text-right">Manage</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/70">
          {items.map((m) => (
            <tr key={m.membership_id} className="hover:bg-slate-800/30">
              <td className="td font-medium text-white">{m.full_name}</td>
              <td className="td text-slate-400">{m.email}</td>
              <td className="td">
                <Badge tone={m.role === 'owner' ? 'cyan' : 'grey'}>{m.role}</Badge>
              </td>
              <td className="td">
                <Badge tone={m.status === 'active' ? 'green' : m.status === 'suspended' ? 'amber' : 'red'}>
                  {m.status}
                </Badge>
              </td>
              <td className="td text-xs text-slate-500">
                {m.last_login_at ? timeAgo(m.last_login_at) : 'never'}
              </td>
              <td className="td text-slate-400">{m.actions_30d}</td>
              <td className="td text-right">
                {m.role === 'attendant' && (
                  <div className="flex justify-end gap-1.5">
                    <Button variant="ghost" className="!px-2.5 !py-1.5 text-xs" onClick={() => setPermFor({ ...m })}>
                      <Shield className="h-3.5 w-3.5" /> Permissions
                    </Button>
                    {m.status === 'active' ? (
                      <Button variant="secondary" className="!px-2.5 !py-1.5 text-xs"
                        onClick={() => setStatus(m, 'suspended')}>Suspend</Button>
                    ) : (
                      <Button variant="success" className="!px-2.5 !py-1.5 text-xs"
                        onClick={() => setStatus(m, 'active')}>Activate</Button>
                    )}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>

      {/* Invite */}
      <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite an attendant">
        <form onSubmit={sendInvite} className="space-y-3.5">
          <Field label="Full name">
            <Input required value={invite.full_name}
              onChange={(e) => setInvite({ ...invite, full_name: e.target.value })} />
          </Field>
          <Field label="Email">
            <Input type="email" required value={invite.email}
              onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
          </Field>
          <p className="text-xs text-slate-500">
            They&apos;ll accept via a one-time link. Default permissions apply - you can adjust them after.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setInviteOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy}>Send invitation</Button>
          </div>
        </form>
      </Modal>

      {/* Invitation token (shown once) */}
      <Modal open={!!inviteResult} onClose={() => setInviteResult(null)} title="Invitation created (share once)">
        {inviteResult && (
          <div className="space-y-3">
            <p className="text-sm text-slate-400">
              Share this link with the attendant before it expires
              ({new Date(inviteResult.expires_at).toLocaleString()}):
            </p>
            <pre className="overflow-x-auto rounded-md border border-slate-700 bg-black/50 p-3 text-xs text-cyan-200">
              {`${location.origin}/invite/${inviteResult.token}`}
            </pre>
            <CopyButton value={`${location.origin}/invite/${inviteResult.token}`} label="Copy invite link" />
            <p className="text-xs text-slate-600">
              Email delivery requires SMTP configuration (see deployment docs); until then share manually.
            </p>
          </div>
        )}
      </Modal>

      {/* Permissions */}
      <Modal open={!!permFor} onClose={() => setPermFor(null)} title="Attendant permissions">
        {permFor && (
          <div className="space-y-4">
            <div className="text-sm text-slate-400">
              {permFor.full_name} · {permFor.email}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(PERMISSION_LABELS).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2.5 rounded-md border border-slate-700/50 px-3 py-2 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    checked={permFor.permissions?.[key] ?? false}
                    onChange={(e) =>
                      setPermFor({
                        ...permFor,
                        permissions: { ...permFor.permissions, [key]: e.target.checked },
                      })
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPermFor(null)}>Cancel</Button>
              <Button variant="primary" onClick={savePerms}>Save permissions</Button>
            </div>
          </div>
        )}
      </Modal>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}
