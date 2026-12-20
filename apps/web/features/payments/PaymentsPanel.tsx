'use client';
import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Receipt, Download, RotateCcw, RefreshCw } from 'lucide-react';
import { api, ApiError } from '@lib/client';
import { Badge, Button, Table, EmptyState, Toast, money, timeAgo, Modal, Field, Input } from '@components/ui';

interface Pay {
  id: string;
  reference: string;
  method: 'cash' | 'mpesa';
  amount: number;
  currency: string;
  status: string;
  transaction_ref: string | null;
  created_at: string;
  paid_at: string | null;
  workstation_code: string | null;
  handled_by_name: string | null;
  receipt_number: string | null;
  session_id: string | null;
}

const tone: Record<string, 'green' | 'amber' | 'red' | 'grey' | 'violet'> = {
  successful: 'green', pending: 'amber', failed: 'red', cancelled: 'grey',
  refunded: 'violet', reversed: 'violet',
};

export function PaymentsPanel({
  items, role, exportHref,
}: {
  items: Pay[];
  role: 'owner' | 'attendant';
  exportHref: string;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState('all');
  const [method, setMethod] = useState('all');
  const [refundFor, setRefundFor] = useState<Pay | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  const filtered = items.filter(
    (p) => (filter === 'all' || p.status === filter) && (method === 'all' || p.method === method),
  );

  async function refund() {
    if (!refundFor) return;
    setBusy(true);
    try {
      await api(`/api/payments/${refundFor.id}/refund`, {
        body: { amount: Number(refundAmount), reason: refundReason },
      });
      setToast({ msg: 'Refund recorded', tone: 'success' });
      setRefundFor(null);
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Refund failed', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  const totals = filtered.reduce(
    (a, p) => (p.status === 'successful' ? { ...a, [p.method]: (a[p.method] ?? 0) + p.amount } : a),
    { cash: 0, mpesa: 0 } as Record<string, number>,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Transactions</h1>
          <p className="text-xs text-slate-500">
            Cash {money(totals.cash)} · M-Pesa {money(totals.mpesa)} (successful, filtered)
          </p>
        </div>
        <div className="flex gap-2">
          <a href={exportHref} className="btn-secondary text-xs">
            <Download className="h-3.5 w-3.5" /> Export CSV
          </a>
          <Button variant="ghost" onClick={() => router.refresh()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="flex rounded-md border border-slate-700/60">
          {['all', 'successful', 'pending', 'failed', 'refunded'].map((f) => (
            <button key={f} onClick={() => setFilter(f)}
              className={`px-3 py-1.5 text-xs capitalize ${filter === f ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400 hover:text-slate-200'}`}>
              {f}
            </button>
          ))}
        </div>
        <div className="flex rounded-md border border-slate-700/60">
          {['all', 'cash', 'mpesa'].map((m) => (
            <button key={m} onClick={() => setMethod(m)}
              className={`px-3 py-1.5 text-xs capitalize ${method === m ? 'bg-violet-500/15 text-violet-300' : 'text-slate-400 hover:text-slate-200'}`}>
              {m}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="panel"><EmptyState title="No transactions" subtitle="Approved payments appear here with receipts." /></div>
      ) : (
        <Table>
          <thead className="bg-slate-900/60">
            <tr>
              <th className="th">Reference</th>
              <th className="th">Method</th>
              <th className="th">Amount</th>
              <th className="th">Status</th>
              <th className="th">Workstation</th>
              <th className="th">M-Pesa receipt</th>
              <th className="th">Handled by</th>
              <th className="th">When</th>
              <th className="th text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {filtered.map((p) => (
              <tr key={p.id} className="hover:bg-slate-800/30">
                <td className="td font-mono text-xs text-slate-300">{p.reference}</td>
                <td className="td"><Badge tone={p.method === 'cash' ? 'amber' : 'violet'}>{p.method.toUpperCase()}</Badge></td>
                <td className="td font-medium text-white">{money(p.amount, p.currency)}</td>
                <td className="td"><Badge tone={tone[p.status] ?? 'grey'}>{p.status}</Badge></td>
                <td className="td text-slate-400">{p.workstation_code ?? '—'}</td>
                <td className="td font-mono text-xs text-slate-400">{p.transaction_ref ?? '—'}</td>
                <td className="td text-slate-400">{p.handled_by_name ?? 'customer'}</td>
                <td className="td text-xs text-slate-500">{timeAgo(p.paid_at ?? p.created_at)}</td>
                <td className="td text-right">
                  <div className="flex justify-end gap-1.5">
                    {p.status === 'successful' && (
                      <Link href={`/dashboard/receipt/${p.id}`} className="btn-ghost !px-2.5 !py-1.5 text-xs">
                        <Receipt className="h-3.5 w-3.5" /> Receipt
                      </Link>
                    )}
                    {p.status === 'successful' && role === 'owner' && (
                      <Button variant="ghost" className="!px-2.5 !py-1.5 text-xs"
                        onClick={() => { setRefundFor(p); setRefundAmount(String(p.amount)); setRefundReason(''); }}>
                        <RotateCcw className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <Modal open={!!refundFor} onClose={() => setRefundFor(null)} title="Process refund">
        {refundFor && (
          <div className="space-y-3.5">
            <p className="text-sm text-slate-400">
              {refundFor.method === 'cash' ? (
                <>Cash refund: marked complete once you hand back the money. The session terminates and the workstation locks.</>
              ) : (
                <>M-Pesa refunds are recorded as pending until a Safaricom reversal is confirmed. The session terminates immediately.</>
              )}
            </p>
            <Field label="Amount">
              <Input type="number" min={0.01} max={refundFor.amount} value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)} />
            </Field>
            <Field label="Reason">
              <Input required minLength={3} value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)} placeholder="e.g. machine fault" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRefundFor(null)}>Cancel</Button>
              <Button variant="danger" loading={busy} onClick={refund}>Process refund</Button>
            </div>
          </div>
        )}
      </Modal>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}
