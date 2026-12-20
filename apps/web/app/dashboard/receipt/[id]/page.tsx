import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Printer, ArrowLeft } from 'lucide-react';
import { getServerTenantContext } from '@lib/server';
import { getReceipt } from '@services/payment-service';
import { getBusinessProfile } from '@services/admin-service';

export const dynamic = 'force-dynamic';

/** Tenant-branded printable receipt (browser print -> PDF). */
export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getServerTenantContext({ permission: 'print_receipts' });

  let receipt: any;
  try {
    receipt = await getReceipt(ctx, id);
  } catch {
    notFound();
  }
  const profile: any = await getBusinessProfile(ctx).catch(() => ({}));
  const data = receipt.data ?? {};
  const currency = profile.currency ?? 'KES';

  return (
    <div className="mx-auto max-w-lg">
      <div className="no-print mb-4 flex items-center justify-between">
        <Link href="/dashboard/payments" className="btn-ghost text-xs">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to transactions
        </Link>
        <ButtonPrint />
      </div>

      <div className="print-sheet panel bg-white p-6 text-slate-900" style={{ color: '#0f172a' }}>
        {/* Header */}
        <div className="mb-4 flex items-start justify-between border-b border-slate-300 pb-3">
          <div>
            <div className="text-lg font-bold" style={{ color: '#0f172a' }}>
              {profile.business_name ?? 'Business'}
            </div>
            <div className="text-xs text-slate-500">
              {profile.physical_location && <div>{profile.physical_location}</div>}
              {profile.phone && <div>{profile.phone}</div>}
              {profile.email && <div>{profile.email}</div>}
            </div>
          </div>
          <div className="text-right text-xs text-slate-500">
            <div className="font-semibold text-slate-700">RECEIPT</div>
            <div className="font-mono">{receipt.receipt_number}</div>
          </div>
        </div>

        {/* Meta */}
        <div className="mb-4 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
          <Row label="Date" value={new Date(receipt.issued_at).toLocaleString('en-KE')} />
          <Row label="Payment ref" value={receipt.reference} mono />
          {receipt.transaction_ref && <Row label="M-Pesa receipt" value={receipt.transaction_ref} mono />}
          <Row label="Method" value={receipt.method.toUpperCase()} />
          <Row label="Workstation" value={data.workstation_code ?? '—'} />
          <Row label="Service" value="Internet browsing session" />
          <Row
            label="Duration approved"
            value={
              data.approved_duration_minutes
                ? `${Math.floor(data.approved_duration_minutes / 60)}h ${data.approved_duration_minutes % 60}m`.replace(/^0h /, '')
                : '—'
            }
          />
          {data.expires_at && <Row label="Session until" value={new Date(data.expires_at).toLocaleTimeString('en-KE')} />}
        </div>

        {/* Amount */}
        <div className="mb-4 flex items-center justify-between rounded-md border border-slate-300 bg-slate-50 px-4 py-3">
          <span className="text-sm font-medium text-slate-600">Amount paid</span>
          <span className="text-xl font-bold" style={{ color: '#0f172a' }}>
            {currency} {Number(receipt.amount).toLocaleString('en-KE')}
          </span>
        </div>

        {profile.tax_enabled && Number(profile.tax_rate) > 0 && (
          <div className="mb-3 text-xs text-slate-500">
            Tax ({profile.tax_rate}%) included · TIN {profile.tax_number ?? '—'}
          </div>
        )}

        <div className="border-t border-dashed border-slate-300 pt-3 text-center text-xs text-slate-500">
          {profile.receipt_footer ?? 'Thank you for your visit.'}
        </div>
        <div className="mt-3 text-center text-[10px] text-slate-400">
          Powered by CyberDeck · {receipt.receipt_number}
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <>
      <span className="text-slate-500">{label}</span>
      <span className={`text-right ${mono ? 'font-mono text-xs' : ''}`} style={{ color: '#0f172a' }}>
        {value}
      </span>
    </>
  );
}

function ButtonPrint() {
  return (
    <button onClick={() => window.print()} className="btn-primary text-xs">
      <Printer className="h-3.5 w-3.5" /> Print / Save PDF
    </button>
  );
}
