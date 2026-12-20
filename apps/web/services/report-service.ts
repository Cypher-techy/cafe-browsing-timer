/**
 * Reporting service: financial, workstation utilization and staff reports
 * from REAL database records (SQL report functions, migration 019), plus
 * CSV export (opens natively in Excel).
 */
import { withContext } from '@lib/db';
import type { TenantContext } from '@lib/auth';

export interface ReportRange {
  from?: string;
  to?: string;
}

function rangeParams(range: ReportRange): [string, string] {
  const from = range.from ?? new Date(Date.now() - 7 * 86400_000).toISOString();
  const to = range.to ?? new Date(Date.now() + 86400_000).toISOString();
  return [from, to];
}

export async function financialReport(ctx: TenantContext, range: ReportRange & { method?: string }) {
  const [from, to] = rangeParams(range);
  const rows = await withContext(ctx.db, (c) =>
    c.query('select * from app.report_financial($1::timestamptz, $2::timestamptz, $3)', [
      from, to, range.method ?? null,
    ]),
  );
  const totals = await withContext(ctx.db, (c) =>
    c.query(
      `select
         coalesce(sum(amount) filter (where status = 'successful'), 0) as gross,
         coalesce(sum(amount) filter (where status = 'successful' and method = 'cash'), 0) as cash,
         coalesce(sum(amount) filter (where status = 'successful' and method = 'mpesa'), 0) as mpesa,
         count(*) filter (where status = 'successful') as tx_success,
         count(*) filter (where status = 'pending') as tx_pending,
         count(*) filter (where status in ('failed','cancelled')) as tx_failed
       from payments
      where tenant_id = $1 and created_at >= $2::timestamptz and created_at < $3::timestamptz`,
      [ctx.tenantId, from, to],
    ),
  );
  return { rows: rows.rows, totals: totals.rows[0], from, to };
}

export async function workstationReport(ctx: TenantContext, range: ReportRange) {
  const [from, to] = rangeParams(range);
  const rows = await withContext(ctx.db, (c) =>
    c.query('select * from app.report_workstations($1::timestamptz, $2::timestamptz)', [from, to]),
  );
  return { rows: rows.rows, from, to };
}

export async function staffReport(ctx: TenantContext, range: ReportRange) {
  const [from, to] = rangeParams(range);
  const rows = await withContext(ctx.db, (c) =>
    c.query('select * from app.report_staff($1::timestamptz, $2::timestamptz)', [from, to]),
  );
  return { rows: rows.rows, from, to };
}

// --- CSV export --------------------------------------------------------------

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(',')];
  for (const r of rows) lines.push(headers.map((h) => esc(r[h])).join(','));
  return lines.join('\n');
}

export async function financialCsv(ctx: TenantContext, range: ReportRange & { method?: string }): Promise<string> {
  const { rows } = await financialReport(ctx, range);
  return toCsv(rows as Record<string, unknown>[]);
}

export async function workstationCsv(ctx: TenantContext, range: ReportRange): Promise<string> {
  const { rows } = await workstationReport(ctx, range);
  return toCsv(rows as Record<string, unknown>[]);
}

export async function staffCsv(ctx: TenantContext, range: ReportRange): Promise<string> {
  const { rows } = await staffReport(ctx, range);
  return toCsv(rows as Record<string, unknown>[]);
}

export async function paymentsCsv(
  ctx: TenantContext,
  range: ReportRange & { method?: string; status?: string },
): Promise<string> {
  const rows = await withContext(ctx.db, async (c) => {
    const params: unknown[] = [ctx.tenantId];
    const where = ['p.tenant_id = $1'];
    if (range.from) { params.push(range.from); where.push(`p.created_at >= $${params.length}`); }
    if (range.to) { params.push(range.to); where.push(`p.created_at < $${params.length}`); }
    if (range.method) { params.push(range.method); where.push(`p.method = $${params.length}`); }
    if (range.status) { params.push(range.status); where.push(`p.status = $${params.length}`); }
    const res = await c.query(
      `select p.reference, p.method, p.amount, p.currency, p.status, p.transaction_ref,
              p.created_at, p.paid_at, w.code as workstation, pr.full_name as handled_by,
              r.receipt_number
         from payments p
         left join workstations w on w.id = p.workstation_id
         left join profiles pr on pr.id = p.handled_by
         left join receipts r on r.payment_id = p.id
        where ${where.join(' and ')}
        order by p.created_at desc limit 10000`,
      params,
    );
    return res.rows;
  });
  return toCsv(rows as Record<string, unknown>[]);
}

export { toCsv };
