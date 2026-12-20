import Link from 'next/link';
import { getServerTenantContext } from '@lib/server';
import { listPayments } from '@services/payment-service';
import { PaymentsPanel } from '@features/payments/PaymentsPanel';

export const dynamic = 'force-dynamic';

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; method?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await getServerTenantContext({ permission: 'view_transactions' });
  const items = await listPayments(ctx, {
    status: sp.status,
    method: sp.method,
    limit: 100,
  });
  return (
    <PaymentsPanel
      items={items as any[]}
      role={ctx.role}
      exportHref={`/api/reports/payments-export?${new URLSearchParams(
        Object.fromEntries(Object.entries(sp).filter(([, v]) => v) as [string, string][]),
      ).toString()}`}
    />
  );
}
