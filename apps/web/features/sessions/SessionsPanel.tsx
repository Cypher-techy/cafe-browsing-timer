'use client';
import React, { useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Pause, Play, TimerOff, PlusCircle, RefreshCw,
} from 'lucide-react';
import { api, ApiError } from '@lib/client';
import {
  Badge, Button, Input, Field, Modal, Toast, Table, EmptyState,
  money, fmtDuration, fmtCountdown, timeAgo,
} from '@components/ui';

interface Sess {
  id: string;
  status: string;
  workstation_code: string;
  approved_duration_minutes: number;
  amount_paid: number;
  currency: string;
  started_at: string | null;
  expires_at: string | null;
  remaining_seconds: number | null;
  attendant_name: string | null;
  created_at: string;
  end_reason: string | null;
}

const tone: Record<string, 'cyan' | 'green' | 'amber' | 'grey' | 'red' | 'violet'> = {
  active: 'green', authorized: 'cyan', paused: 'amber',
  expired: 'grey', terminated: 'red', cancelled: 'grey', pending: 'grey',
};

export function SessionsPanel({
  items, role, permissions,
}: {
  items: Sess[];
  role: 'owner' | 'attendant';
  permissions: Record<string, boolean>;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState('live');
  const [extendFor, setExtendFor] = useState<Sess | null>(null);
  const [extendMins, setExtendMins] = useState('30');
  const [extendPaid, setExtendPaid] = useState(true);
  const [extendAmount, setExtendAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  const refresh = useCallback(() => router.refresh(), [router]);
  const canExtend = role === 'owner' || permissions.extend_sessions === true;
  const canTerminate = role === 'owner' || permissions.terminate_sessions === true;

  const live = ['authorized', 'active', 'paused'];
  const filtered = items.filter((s) =>
    filter === 'live' ? live.includes(s.status)
    : filter === 'all' ? true
    : s.status === filter,
  );

  async function action(s: Sess, act: 'pause' | 'resume' | 'terminate') {
    setBusy(true);
    try {
      await api(`/api/sessions/${s.id}`, { body: { action: act } });
      setToast({ msg: `Session ${act}ed`, tone: 'success' });
      refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Failed', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function extend() {
    if (!extendFor) return;
    setBusy(true);
    try {
      const res = await api<{ new_expires_at: string; command_id: string | null }>(
        `/api/sessions/${extendFor.id}`,
        {
          body: {
            action: 'extend',
            minutes: Number(extendMins),
            reason: extendPaid ? 'paid' : 'complimentary',
            amount_received: extendPaid ? Number(extendAmount || 0) : undefined,
          },
        },
      );
      setToast({
        msg: `Extended to ${new Date(res.new_expires_at).toLocaleTimeString()}${
          res.command_id ? ' - device notified' : ' - device offline, lease will sync'
        }`,
        tone: 'success',
      });
      setExtendFor(null);
      refresh();
    } catch (err) {
      setToast({
        msg: err instanceof ApiError
          ? (err.message === 'insufficient_amount' ? 'Amount received is less than the extension price.'
            : err.message === 'session_not_active' ? 'Session is no longer active.'
            : err.message)
          : 'Extension failed',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Browsing sessions</h1>
          <p className="text-xs text-slate-500">{items.filter((s) => live.includes(s.status)).length} live now</p>
        </div>
        <Button variant="ghost" onClick={refresh}><RefreshCw className="h-4 w-4" /> Refresh</Button>
      </div>

      <div className="flex rounded-md border border-slate-700/60 w-fit">
        {[['live', 'Live'], ['expired', 'Expired'], ['terminated', 'Terminated'], ['all', 'All']].map(([f, label]) => (
          <button
            key={f as string}
            onClick={() => setFilter(f as string)}
            className={`px-3.5 py-1.5 text-xs ${filter === f ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400 hover:text-slate-200'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="panel"><EmptyState title="No sessions" subtitle="Authorized sessions appear here with live countdowns." /></div>
      ) : (
        <Table>
          <thead className="bg-slate-900/60">
            <tr>
              <th className="th">Workstation</th>
              <th className="th">Status</th>
              <th className="th">Duration</th>
              <th className="th">Paid</th>
              <th className="th">Remaining</th>
              <th className="th">Attendant</th>
              <th className="th">Started</th>
              <th className="th text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {filtered.map((s) => (
              <tr key={s.id} className="hover:bg-slate-800/30">
                <td className="td font-medium text-white">{s.workstation_code}</td>
                <td className="td">
                  <Badge tone={tone[s.status] ?? 'grey'}>{s.status}</Badge>
                  {s.end_reason && <span className="ml-1.5 text-[10px] text-slate-600">{s.end_reason}</span>}
                </td>
                <td className="td">{fmtDuration(s.approved_duration_minutes)}</td>
                <td className="td">{money(s.amount_paid, s.currency)}</td>
                <td className="td font-mono tabular-nums text-cyan-300">
                  {live.includes(s.status) && s.remaining_seconds != null
                    ? s.status === 'paused' ? 'paused' : fmtCountdown(s.remaining_seconds)
                    : '—'}
                </td>
                <td className="td text-slate-400">{s.attendant_name ?? 'customer'}</td>
                <td className="td text-xs text-slate-500">{s.started_at ? timeAgo(s.started_at) : timeAgo(s.created_at)}</td>
                <td className="td text-right">
                  <div className="flex justify-end gap-1.5">
                    {s.status === 'active' && canExtend && (
                      <Button variant="secondary" className="!px-2.5 !py-1.5 text-xs"
                        onClick={() => { setExtendFor(s); setExtendMins('30'); setExtendAmount(''); }}>
                        <PlusCircle className="h-3.5 w-3.5" /> Extend
                      </Button>
                    )}
                    {s.status === 'active' && canExtend && (
                      <Button variant="ghost" className="!px-2.5 !py-1.5 text-xs" disabled={busy}
                        onClick={() => action(s, 'pause')}>
                        <Pause className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {s.status === 'paused' && canExtend && (
                      <Button variant="ghost" className="!px-2.5 !py-1.5 text-xs" disabled={busy}
                        onClick={() => action(s, 'resume')}>
                        <Play className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {live.includes(s.status) && canTerminate && (
                      <Button variant="danger" className="!px-2.5 !py-1.5 text-xs" disabled={busy}
                        onClick={() => { if (confirm('Terminate this session? The workstation will lock.')) action(s, 'terminate'); }}>
                        <TimerOff className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <Modal open={!!extendFor} onClose={() => setExtendFor(null)} title="Extend session">
        {extendFor && (
          <div className="space-y-4">
            <div className="text-sm text-slate-400">
              {extendFor.workstation_code} · currently {fmtDuration(extendFor.approved_duration_minutes)} ·{' '}
              expires {extendFor.expires_at ? new Date(extendFor.expires_at).toLocaleTimeString() : '—'}
            </div>
            <Field label="Additional minutes">
              <Input type="number" min={5} step={5} value={extendMins}
                onChange={(e) => setExtendMins(e.target.value)} />
            </Field>
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" checked={extendPaid} onChange={(e) => setExtendPaid(e.target.checked)} />
              Paid extension (record a cash payment)
            </label>
            {extendPaid && (
              <Field label="Amount received (KES)">
                <Input type="number" min={0} value={extendAmount}
                  onChange={(e) => setExtendAmount(e.target.value)} placeholder="e.g. 25" />
              </Field>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setExtendFor(null)}>Cancel</Button>
              <Button variant="primary" loading={busy} onClick={extend}>Extend session</Button>
            </div>
          </div>
        )}
      </Modal>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}
