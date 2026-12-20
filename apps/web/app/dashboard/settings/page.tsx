import { getServerTenantContext } from '@lib/server';
import { getBusinessProfile, getBusinessSettings } from '@services/admin-service';
import { SettingsPanel } from '@features/settings/SettingsPanel';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const ctx = await getServerTenantContext();
  if (ctx.role !== 'owner') {
    return <div className="panel p-6 text-sm text-slate-400">Business settings are restricted to the owner.</div>;
  }
  const [profile, settings] = await Promise.all([
    getBusinessProfile(ctx),
    getBusinessSettings(ctx),
  ]);
  return <SettingsPanel profile={profile as any} settings={settings as any} />;
}
