import Link from 'next/link';
import { Download, BarChart3, Users, Monitor } from 'lucide-react';
import { getServerTenantContext } from '@lib/server';
import { financialReport, workstationReport, staffReport } from '@services/report-service';
import { money, fmtDuration } from '@components/ui';

export const dynamic = 'force-dynamic';

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await getServerTenantContext({ permission: 'view_reports' });
  const range = { from: sp.from, to: sp.to };

  const [fin, ws, staff] = await Promise.all([
    financialReport(ctx, range),
    workstationReport(ctx, range),
    staffReport(ctx, range),
  ]);

  const q = new URLSearchParams(
    Object.fromEntries(Object.entries(range).filter(([, v]) => v) as [string, string][]),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Reports</h1>
          <p className="text-xs text-slate-500">
            {new Date(fin.from).toLocaleDateString()} – {new Date(fin.to).toLocaleDateString()} · from real records
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`/api/reports/financial?${q}&format=csv`} className="btn-secondary text-xs">
            <Download className="h-3.5 w-3.5" /> Financial CSV
          </a>
          <a href={`/api/reports/workstations?${q}&format=csv`} className="btn-secondary text-xs">
            <Download className="h-3.5 w-3.5" /> Workstations CSV
          </a>
          <a href={`/api/reports/staff?${q}&format=csv`} className="btn-secondary text-xs">
            <Download className="h-3.5 w-3.5" /> Staff CSV
          </a>
          <a href={`/api/reports/payments-export?${q}`} className="btn-secondary text-xs">
            <Download className="h-3.5 w-3.5" /> Raw transactions CSV
          </a>
        </div>
      </div>

      {/* Financial summary */}
      <div className="panel p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-200">
          <BarChart3 className="h-4 w-4 text-emerald-400" /> Financial summary
        </h2>
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-md border border-slate-700/50 p-3">
            <div className="text-xs text-slate-500">Gross (successful)</div>
            <div className="text-xl font-semibold text-emerald-300">{money(fin.totals.gross)}</div>
          </div>
          <div className="rounded-md border border-slate-700/50 p-3">
            <div className="text-xs text-slate-500">Cash</div>
            <div className="text-xl font-semibold text-cyan-300">{money(fin.totals.cash)}</div>
          </div>
          <div className="rounded-md border border-slate-700/50 p-3">
            <div className="text-xs text-slate-500">M-Pesa</div>
            <div className="text-xl font-semibold text-violet-300">{money(fin.totals.mpesa)}</div>
          </div>
          <div className="rounded-md border border-slate-700/50 p-3">
            <div className="text-xs text-slate-500">Failed / pending</div>
            <div className="text-xl font-semibold text-amber-300">
              {fin.totals.tx_failed} / {fin.totals.tx_pending}
            </div>
          </div>
        </div>
        {fin.rows.length === 0 ? (
          <p className="text-sm text-slate-600">No payments in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wider text-slate-500">
                  <th className="py-1.5 pr-4">Day</th>
                  <th className="py-1.5 pr-4">Method</th>
                  <th className="py-1.5 pr-4">Successful</th>
                  <th className="py-1.5 pr-4">Amount</th>
                  <th className="py-1.5 pr-4">Pending</th>
                  <th className="py-1.5">Failed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {fin.rows.map((r: any, i: number) => (
                  <tr key={i}>
                    <td className="py-1.5 pr-4 text-slate-300">{new Date(r.day).toLocaleDateString()}</td>
                    <td className="py-1.5 pr-4"><span className={r.method === 'cash' ? 'text-cyan-300' : 'text-violet-300'}>{r.method}</span></td>
                    <td className="py-1.5 pr-4 text-slate-300">{r.successful_count}</td>
                    <td className="py-1.5 pr-4 font-medium text-white">{money(r.successful_amount)}</td>
                    <td className="py-1.5 pr-4 text-slate-400">{r.pending_count}</td>
                    <td className="py-1.5 text-slate-400">{r.failed_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Workstation utilization */}
      <div className="panel p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-200">
          <Monitor className="h-4 w-4 text-cyan-400" /> Workstation utilization
        </h2>
        {ws.rows.length === 0 ? (
          <p className="text-sm text-slate-600">No data in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wider text-slate-500">
                  <th className="py-1.5 pr-4">Code</th>
                  <th className="py-1.5 pr-4">Name</th>
                  <th className="py-1.5 pr-4">Sessions</th>
                  <th className="py-1.5 pr-4">Total time</th>
                  <th className="py-1.5 pr-4">Avg session</th>
                  <th className="py-1.5 pr-4">Expired</th>
                  <th className="py-1.5">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {ws.rows.map((r: any) => (
                  <tr key={r.workstation_id}>
                    <td className="py-1.5 pr-4 font-medium text-white">{r.code}</td>
                    <td className="py-1.5 pr-4 text-slate-400">{r.name}</td>
                    <td className="py-1.5 pr-4 text-slate-300">{r.total_sessions}</td>
                    <td className="py-1.5 pr-4 text-slate-300">{fmtDuration(r.total_minutes)}</td>
                    <td className="py-1.5 pr-4 text-slate-400">{fmtDuration(r.avg_minutes)}</td>
                    <td className="py-1.5 pr-4 text-amber-300">{r.expired_sessions}</td>
                    <td className="py-1.5 font-medium text-white">{money(r.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Staff activity */}
      <div className="panel p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-200">
          <Users className="h-4 w-4 text-violet-400" /> Staff activity
        </h2>
        {staff.rows.length === 0 ? (
          <p className="text-sm text-slate-600">No staff activity in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wider text-slate-500">
                  <th className="py-1.5 pr-4">Staff</th>
                  <th className="py-1.5 pr-4">Role</th>
                  <th className="py-1.5 pr-4">Cash approvals</th>
                  <th className="py-1.5 pr-4">Cash amount</th>
                  <th className="py-1.5 pr-4">Sessions started</th>
                  <th className="py-1.5 pr-4">Extended</th>
                  <th className="py-1.5">Commands</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {staff.rows.map((r: any) => (
                  <tr key={r.user_id}>
                    <td className="py-1.5 pr-4 font-medium text-white">{r.full_name}</td>
                    <td className="py-1.5 pr-4 text-slate-400">{r.role}</td>
                    <td className="py-1.5 pr-4 text-slate-300">{r.cash_approvals}</td>
                    <td className="py-1.5 pr-4 text-slate-300">{money(r.cash_amount)}</td>
                    <td className="py-1.5 pr-4 text-slate-300">{r.sessions_started}</td>
                    <td className="py-1.5 pr-4 text-slate-300">{r.sessions_extended}</td>
                    <td className="py-1.5 text-slate-300">{r.commands_issued}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
