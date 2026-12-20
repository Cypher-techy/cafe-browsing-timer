import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { resolvePublicWorkstation } from '@services/request-service';
import { quote } from '@services/pricing-service';

export const dynamic = 'force-dynamic';

/**
 * Public kiosk endpoint: business branding + pricing for one workstation.
 * Exposes only what a customer at that machine needs to see.
 */
export const GET = handler(async (req: NextRequest, ctx: { params: Promise<{ code: string }> }) => {
  const { code } = await ctx.params;
  const ws = await resolvePublicWorkstation(code);
  if (!ws) return json({ error: 'workstation_not_found' }, 404);

  const pricing = await quote(ws.tenant_id, {}).catch(() => null);
  const defaults = pricing?.pricing ?? null;

  return json({
    workstation: {
      code: ws.code,
      name: ws.name,
      status: ws.status,
      operating_system: ws.operating_system,
    },
    business: {
      name: ws.business_name,
      logo_url: `/api/public/branding/${ws.tenant_id}`,
      welcome_message: ws.welcome_message,
      currency: ws.currency,
    },
    payments: {
      cash: ws.allow_cash,
      mpesa: ws.allow_mpesa,
    },
    selection: {
      self_service: ws.allow_self_selection,
      extension_allowed: ws.extension_allowed,
    },
    pricing: defaults
      ? {
          billing_method: defaults.config.billing_method,
          hourly_rate: defaults.config.hourly_rate,
          per_minute_rate: defaults.config.per_minute_rate,
          minimum_minutes: defaults.config.minimum_minutes,
          maximum_minutes: defaults.config.maximum_minutes,
          increment_minutes: defaults.config.increment_minutes,
          allow_custom_duration: defaults.config.allow_custom_duration,
          packages: defaults.packages,
        }
      : null,
  });
});
