import Link from 'next/link';
import { getServerTenantContext } from '@lib/server';
import { getMpesaConfig } from '@services/pricing-admin-service';
import { getBusinessSettings } from '@services/admin-service';
import { PaymentsConfigPanel } from '@features/settings/PaymentsConfigPanel';

export const dynamic = 'force-dynamic';

export default async function PaymentsConfigPage() {
  const ctx = await getServerTenantContext();
  if (ctx.role !== 'owner') {
    return <div className="panel p-6 text-sm text-slate-400">Payment configuration is restricted to the owner.</div>;
  }
  const [config, settings] = await Promise.all([
    getMpesaConfig(ctx),
    getBusinessSettings(ctx),
  ]);
  return <PaymentsConfigPanel config={config} allowMpesa={settings.allow_mpesa_payments} />;
}
