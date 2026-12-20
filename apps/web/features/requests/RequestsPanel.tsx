'use client';
/**
 * Customer requests + CASH APPROVAL workflow.
 *
 * The approver enters the ACTUAL amount received; the server recomputes the
 * permitted duration from the tenant's pricing rule, then authorizes the
 * session, issues the lease, queues the unlock and creates the receipt - all
 * in one transaction. Duplicate approvals are rejected by the backend.
 */
import React, { useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Banknote, Smartphone, XCircle, Ban, CheckCircle2, RefreshCw } from 'lucide-react';
import { api, ApiError } from '@lib/client';
import {
  Badge, Button, Input, Field, Modal, Toast, Table, EmptyState,
  timeAgo, money, fmtDuration, Select,
} from '@components/ui';

interface Req {
  id: string;
  request_code: string;
  workstation_code: string;
  duration_minutes: number;
  quoted_amount: number;
  actual_amount_received: number | null;
  approved_duration_minutes: number | null;
  currency: string;
  payment_method: 'cash' | 'mpesa';
  status: string;
  customer_phone: string | null;
  created_at: string;
  expires_at: string;
  handled_by_name: string | null;
}

const statusTone: Record<string, 'amber' | 'violet' | 'green' | 'red' | 'grey'> = {
  awaiting_cash_confirmation: 'amber',
  awaiting_payment: 'grey',
  mpesa_pending: 'violet',
  approved: 'green',
  rejected: 'red',
  failed: 'red',
  expired: 'grey',
  cancelled: 'grey',
};

export function RequestsPanel({
  items, role, permissions,
}: {
  items: Req[];
  role: 'owner' | 'attendant';
  permissions: Record<string, boolean>;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState('pending');
  const [approveFor, setApproveFor] = useState<Req | null>(null);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  const canApprove = role === 'owner' || permissions.approve_cash === true;
  const refresh = useCallback(() => router.refresh(), [router]);

  const pendingStatuses = ['awaiting_cash_confirmation', 'mpesa_pending', 'awaiting_payment'];
  const filtered = items.filter((r) =>
    filter === 'pending' ? pendingStatuses.includes(r.status)
    : filter === 'all' ? true
    : r.status === filter,
  );

  function openApprove(r: Req) {
    setApproveFor(r);
    setAmount(String(r.quoted_amount));
  }

  async function approve() {
    if (!approveFor) return;
    setBusy(true);
    try {
      const res = await api<{
        approved_duration_minutes: number;
        actual_amount: number;
        receipt_number: string;
        command_reachable: boolean;
        command_id: string | null;
      }>(`/api/requests/${approveFor.id}/approve`, {
        body: { actual_amount: Number(amount) },
      });
      setToast({
        msg: `Approved: ${money(res.actual_amount, approveFor.currency)} -> ${fmtDuration(res.approved_duration_minutes)} authorized. ${
          res.command_id
            ? res.command_reachable
              ? 'Unlock queued for device.'
              : 'Workstation offline - unlock queued until it reconnects.'
            : 'No device registered - unlock could not be queued.'
        } Receipt ${res.receipt_number}.`,
        tone: 'success',
      });
      setApproveFor(null);
      refresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'approval_failed';
      setToast({
        msg:
          msg === 'already_approved' ? 'This request was already approved.'
          : msg === 'already_processed' ? 'This request is no longer pending.'
          : msg === 'amount_too_small' ? 'Amount received is too small for the minimum session.'
          : msg === 'workstation_busy' ? 'Workstation already has a live session.'
          : `Approval failed: ${msg}`,
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  async function act(r: Req, action: 'reject' | 'cancel') {
    try {
      await api(`/api/requests/${r.id}/${action}`, { body: {} });
      setToast({ msg: `Request ${action}ed`, tone: 'success' });
      refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Failed', tone: 'error' });
    }
  }

  const pendingCount = items.filter((r) => pendingStatuses.includes(r.status)).length;
  const projectedDuration = approveFor
    ? previewDuration(Number(amount), approveFor)
    : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Customer requests</h1>
          <p className="text-xs text-slate-500">
            {pendingCount} pending · approve cash after the customer pays your attendant
          </p>
        </div>
        <Button variant="ghost" onClick={refresh}>
          <RefreshCw className="h-4 w-4" /> Refresh
        </Button>
      </div>

      <div className="flex rounded-md border border-slate-700/60 w-fit">
        {[['pending', `Pending (${pendingCount})`], ['approved', 'Approved'], ['all', 'All']].map(([f, label]) => (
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
        <div className="panel">
          <EmptyState
            title="No requests here"
            subtitle="Requests from customer welcome screens appear in real time."
          />
        </div>
      ) : (
        <Table>
          <thead className="bg-slate-900/60">
            <tr>
              <th className="th">Workstation</th>
              <th className="th">Request</th>
              <th className="th">Duration</th>
              <th className="th">Quoted</th>
              <th className="th">Method</th>
              <th className="th">Status</th>
              <th className="th">Received</th>
              <th className="th">Created</th>
              <th className="th text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {filtered.map((r) => (
              <tr key={r.id} className="hover:bg-slate-800/30">
                <td className="td font-medium text-white">{r.workstation_code}</td>
                <td className="td font-mono text-xs text-slate-400">{r.request_code}</td>
                <td className="td">{fmtDuration(r.duration_minutes)}</td>
                <td className="td">{money(r.quoted_amount, r.currency)}</td>
                <td className="td">
                  <Badge tone={r.payment_method === 'cash' ? 'amber' : 'violet'}>
                    {r.payment_method === 'cash' ? <Banknote className="h-3 w-3" /> : <Smartphone className="h-3 w-3" />}
                    {r.payment_method.toUpperCase()}
                  </Badge>
                </td>
                <td className="td">
                  <Badge tone={statusTone[r.status] ?? 'grey'}>{r.status.replace(/_/g, ' ')}</Badge>
                </td>
                <td className="td">
                  {r.actual_amount_received != null
                    ? `${money(r.actual_amount_received, r.currency)} → ${fmtDuration(r.approved_duration_minutes ?? 0)}`
                    : r.status === 'mpesa_pending'
                      ? <span className="text-xs text-slate-500">awaiting callback</span>
                      : '—'}
                </td>
                <td className="td text-xs text-slate-500">{timeAgo(r.created_at)}</td>
                <td className="td text-right">
                  <div className="flex justify-end gap-1.5">
                    {r.status === 'awaiting_cash_confirmation' && canApprove && (
                      <Button variant="success" className="!px-3 !py-1.5 text-xs" onClick={() => openApprove(r)}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve cash
                      </Button>
                    )}
                    {pendingStatuses.includes(r.status) && (
                      <>
                        <Button variant="ghost" className="!px-2.5 !py-1.5 text-xs" onClick={() => act(r, 'reject')}>
                          <XCircle className="h-3.5 w-3.5" /> Reject
                        </Button>
                        <Button variant="ghost" className="!px-2.5 !py-1.5 text-xs" onClick={() => act(r, 'cancel')}>
                          <Ban className="h-3.5 w-3.5" /> Cancel
                        </Button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {/* Cash approval modal */}
      <Modal
        open={!!approveFor}
        onClose={() => setApproveFor(null)}
        title="Approve cash payment"
      >
        {approveFor && (
          <div className="space-y-4">
            <div className="rounded-md border border-slate-700/60 bg-slate-900/50 p-3 text-sm">
              <div className="grid grid-cols-2 gap-2 text-slate-400">
                <span>Workstation</span>
                <span className="text-right font-medium text-white">{approveFor.workstation_code}</span>
                <span>Requested</span>
                <span className="text-right text-white">
                  {fmtDuration(approveFor.duration_minutes)} @ {money(approveFor.quoted_amount, approveFor.currency)}
                </span>
                <span>Rate</span>
                <span className="text-right text-white">
                  {money(approveFor.quoted_amount / (approveFor.duration_minutes / 60), approveFor.currency)}/hour
                </span>
                <span>Request ID</span>
                <span className="text-right font-mono text-xs">{approveFor.request_code}</span>
              </div>
            </div>

            <Field
              label="Actual cash received (KES)"
              hint="The server calculates the browsing time this amount can buy - minimum session rules apply."
            >
              <Input
                type="number"
                min={0}
                step="1"
                autoFocus
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="e.g. 50"
              />
            </Field>

            {projectedDuration !== null && (
              <div className={`rounded-md border px-3 py-2.5 text-sm ${
                projectedDuration.ok
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-red-500/40 bg-red-500/10 text-red-200'
              }`}>
                {projectedDuration.ok ? (
                  <>Approved duration: <strong>{fmtDuration(projectedDuration.minutes)}</strong></>
                ) : (
                  <>Amount too small for a valid session.</>
                )}
              </div>
            )}

            <p className="text-xs text-slate-500">
              Approving creates the payment record, authorizes the session, issues a signed
              lease, queues the unlock command and generates a receipt - atomically.
            </p>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setApproveFor(null)}>Cancel</Button>
              <Button
                variant="success"
                loading={busy}
                disabled={projectedDuration ? !projectedDuration.ok : true}
                onClick={approve}
              >
                Confirm &amp; authorize session
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}

/**
 * Client-side PREVIEW of the server calculation (hourly only) so the approver
 * sees the duration before confirming. The server independently recomputes
 * the authoritative value - this display is never trusted.
 */
function previewDuration(amount: number, r: Req): { ok: boolean; minutes: number } | null {
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, minutes: 0 };
  const hourly = r.quoted_amount / (r.duration_minutes / 60);
  if (hourly <= 0) return { ok: false, minutes: 0 };
  const minutes = Math.floor((amount / hourly) * 60);
  return { ok: minutes >= 10, minutes };
}
