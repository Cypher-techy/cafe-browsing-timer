import Link from 'next/link';
import {
  Monitor, MonitorCheck, Lock, WifiOff, Wrench, Timer, Inbox, Wallet,
  ArrowRight, AlertTriangle,
} from 'lucide-react';
import { getServerTenantContext } from '@lib/server';
import { withContext } from '@lib/db';
import { StatCard, Badge, timeAgo, money, fmtCountdown, EmptyState, StatusDot } from '@components/ui';

export const dynamic = 'force-dynamic';

export default async function OverviewPage() {
  const ctx = await getServerTenantContext({ permission: 'view_workstations' });

  const overview = await withContext(ctx.db, async (c) => {
    const o = await c.query('select app.dashboard_overview() as data');
    const pending = await c.query(
      `select r.id, r.request_code, r.duration_minutes, r.quoted_amount, r.payment_method,
              r.status, r.created_at, w.code as workstation_code
         from customer_session_requests r
         join workstations w on w.id = r.workstation_id
        where r.tenant_id = $1
          and r.status in ('awaiting_cash_confirmation','mpesa_pending','awaiting_payment')
        order by r.created_at desc limit 8`,
      [ctx.tenantId],
    );
    const active = await c.query(
      `select s.id, s.status, s.expires_at, s.approved_duration_minutes, s.amount_paid,
              w.code as workstation_code,
              greatest(0, floor(extract(epoch from (s.expires_at - now()))))::int as remaining
         from browsing_sessions s
         join workstations w on w.id = s.workstation_id
        where s.tenant_id = $1 and s.status in ('authorized','active','paused')
        order by s.expires_at asc limit 8`,
      [ctx.tenantId],
    );
    return { data: o.rows[0].data, pending: pending.rows, active: active.rows };
  });

  const d = overview.data as {
    workstations: { total: number; available: number; occupied: number; locked: number; offline: number; maintenance: number };
    sessions: { active_sessions: number };
    requests: { pending_cash: number; pending_mpesa: number; pending_customer: number; pending_total: number };
    revenue: { today_total: number; today_cash: number; today_mpesa: number; today_count: number; pending_payments: number };
    staff: { active_attendants: number };
    recent_events: Array<{ id: string; event_type: string; severity: string; message: string; created_at: string }>;
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-white">Operations overview</h1>
          <p className="text-xs text-slate-500">Live status of your entire floor</p>
        </div>
        <Link href="/dashboard/workstations" className="btn-secondary text-xs">
          Workstation grid <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* Workstation states */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Registered" value={d.workstations.total} icon={<Monitor className="h-4 w-4" />} accent="grey" />
        <StatCard label="Available" value={d.workstations.available} icon={<MonitorCheck className="h-4 w-4" />} accent="green" />
        <StatCard label="Occupied" value={d.workstations.occupied} icon={<Timer className="h-4 w-4" />} accent="cyan" />
        <StatCard label="Locked" value={d.workstations.locked} icon={<Lock className="h-4 w-4" />} accent="grey" />
        <StatCard label="Offline" value={d.workstations.offline} icon={<WifiOff className="h-4 w-4" />} accent="red" />
        <StatCard label="Maintenance" value={d.workstations.maintenance} icon={<Wrench className="h-4 w-4" />} accent="amber" />
      </div>

      {/* Money + requests */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Today's revenue" value={money(d.revenue.today_total)} accent="green" sub={`${d.revenue.today_count} payments`} />
        <StatCard label="Cash today" value={money(d.revenue.today_cash)} accent="cyan" />
        <StatCard label="M-Pesa today" value={money(d.revenue.today_mpesa)} accent="violet" />
        <StatCard label="Pending requests" value={d.requests.pending_total} accent="amber"
          sub={`${d.requests.pending_cash} cash · ${d.requests.pending_mpesa} M-Pesa`} icon={<Inbox className="h-4 w-4" />} />
        <StatCard label="Active sessions" value={d.sessions.active_sessions} accent="blue"
          sub={`${d.staff.active_attendants} attendants on duty`} icon={<Timer className="h-4 w-4" />} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Pending approvals */}
        <div className="panel">
          <div className="flex items-center justify-between border-b border-slate-700/50 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-200">Needs your attention</h2>
            <Link href="/dashboard/requests" className="text-xs text-cyan-400 hover:underline">View all</Link>
          </div>
          {overview.pending.length === 0 ? (
            <EmptyState title="No pending requests" subtitle="New customer requests appear here instantly." />
          ) : (
            <ul className="divide-y divide-slate-800/70">
              {overview.pending.map((r: any) => (
                <li key={r.id} className="flex items-center justify-between px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-medium text-slate-200">{r.workstation_code}</span>
                      <Badge tone={r.payment_method === 'cash' ? 'amber' : 'violet'}>
                        {r.payment_method === 'cash' ? 'CASH' : 'M-PESA'}
                      </Badge>
                      <span className="text-slate-500">{r.duration_minutes} min</span>
                    </div>
                    <div className="text-xs text-slate-500">
                      {r.request_code} · {money(r.quoted_amount)} · {timeAgo(r.created_at)}
                    </div>
                  </div>
                  <Link href="/dashboard/requests" className="btn-primary !px-3 !py-1.5 text-xs">
                    {r.status === 'awaiting_cash_confirmation' ? 'Approve' : 'Track'}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Active sessions */}
        <div className="panel">
          <div className="flex items-center justify-between border-b border-slate-700/50 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-200">Active sessions</h2>
            <Link href="/dashboard/sessions" className="text-xs text-cyan-400 hover:underline">View all</Link>
          </div>
          {overview.active.length === 0 ? (
            <EmptyState title="No active sessions" subtitle="Approved sessions count down here in real time." />
          ) : (
            <ul className="divide-y divide-slate-800/70">
              {overview.active.map((s: any) => (
                <li key={s.id} className="flex items-center justify-between px-4 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <StatusDot status={s.status === 'paused' ? 'maintenance' : 'occupied'} />
                    <div>
                      <div className="text-sm font-medium text-slate-200">{s.workstation_code}</div>
                      <div className="text-xs text-slate-500">
                        {s.status} · {money(s.amount_paid)} · {s.approved_duration_minutes} min
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-sm font-semibold text-cyan-300 tabular-nums">
                      {s.status === 'paused' ? 'paused' : fmtCountdown(s.remaining ?? 0)}
                    </div>
                    <div className="text-[10px] text-slate-600">
                      {s.status === 'paused' ? 'paused' : 'remaining'}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Recent events */}
      <div className="panel">
        <div className="border-b border-slate-700/50 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-200">Recent workstation events</h2>
        </div>
        {d.recent_events.length === 0 ? (
          <EmptyState title="No events yet" />
        ) : (
          <ul className="divide-y divide-slate-800/70">
            {d.recent_events.map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                <Badge tone={e.severity === 'critical' ? 'red' : e.severity === 'warning' ? 'amber' : 'grey'}>
                  {e.event_type}
                </Badge>
                <span className="min-w-0 flex-1 truncate text-slate-400">{e.message}</span>
                <span className="shrink-0 text-xs text-slate-600">{timeAgo(e.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
