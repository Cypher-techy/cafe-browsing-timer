import { getServerTenantContext } from '@lib/server';
import { getPricing } from '@services/pricing-admin-service';
import { PricingPanel } from '@features/pricing/PricingPanel';

export const dynamic = 'force-dynamic';

export default async function PricingPage() {
  const ctx = await getServerTenantContext();
  if (ctx.role !== 'owner') {
    return (
      <div className="panel p-6 text-sm text-slate-400">
        Pricing configuration is restricted to the business owner.
      </div>
    );
  }
  const data = await getPricing(ctx);
  return <PricingPanel rule={data.rule as any} packages={data.packages as any[]} />;
}
