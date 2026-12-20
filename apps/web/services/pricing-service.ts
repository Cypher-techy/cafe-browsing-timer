/**
 * Pricing service: loads tenant pricing configuration and produces quotes
 * through @cyberdeck/pricing-engine. The server is the only authority on
 * prices - client-provided amounts are never trusted.
 */
import { PoolClient } from 'pg';
import {
  quoteDuration, computeDurationFromAmount, quoteExtension, computeAmount,
  type PricingConfig, type PricingPackage, type QuoteResult,
} from '@cyberdeck/pricing-engine';
import { withContext, NotFoundError } from '@lib/db';

export interface PricingSnapshot {
  config: PricingConfig;
  plan_id: string;
  plan_name: string;
  currency: string;
  packages: PricingPackage[];
}

export function rowToConfig(r: Record<string, unknown>): PricingConfig {
  return {
    billing_method: r.billing_method as PricingConfig['billing_method'],
    hourly_rate: Number(r.hourly_rate),
    per_minute_rate: Number(r.per_minute_rate),
    session_rate: Number(r.session_rate),
    minimum_minutes: Number(r.minimum_minutes),
    maximum_minutes: Number(r.maximum_minutes),
    increment_minutes: Number(r.increment_minutes),
    rounding_policy: r.rounding_policy as PricingConfig['rounding_policy'],
    minimum_charge: Number(r.minimum_charge),
    allow_custom_duration: Boolean(r.allow_custom_duration),
  };
}

/** Load active pricing for a tenant (optionally inside an existing tx). */
export async function loadPricing(tenantId: string, client?: PoolClient): Promise<PricingSnapshot> {
  const run = async (c: PoolClient) => {
    const rule = await c.query(
      `select r.*, p.id as plan_id, p.name as plan_name, bp.currency
         from pricing_rules r
         join pricing_plans p on p.id = r.plan_id
         left join business_profiles bp on bp.tenant_id = r.tenant_id
        where r.tenant_id = $1 and r.is_active
        limit 1`,
      [tenantId],
    );
    if (!rule.rowCount) throw new NotFoundError('pricing_not_configured');
    const row = rule.rows[0];
    const pkgs = await c.query(
      `select id, name, duration_minutes, price from pricing_packages
        where tenant_id = $1 and active order by sort_order, price`,
      [tenantId],
    );
    return {
      config: rowToConfig(row),
      plan_id: row.plan_id as string,
      plan_name: row.plan_name as string,
      currency: (row.currency as string) ?? 'KES',
      packages: pkgs.rows.map((p) => ({
        id: p.id as string,
        name: p.name as string,
        duration_minutes: Number(p.duration_minutes),
        price: Number(p.price),
      })),
    };
  };
  return client ? run(client) : withContext({ role: 'service', tenantId }, run);
}

export interface CustomerQuoteInput {
  duration_minutes?: number;
  package_id?: string;
}

/** Produce a validated quote for a customer selection. */
export async function quote(
  tenantId: string,
  input: CustomerQuoteInput,
  client?: PoolClient,
): Promise<QuoteResult & { currency: string; pricing: PricingSnapshot }> {
  const pricing = await loadPricing(tenantId, client);

  if (input.package_id) {
    const pkg = pricing.packages.find((p) => p.id === input.package_id);
    if (!pkg) return { ok: false, error: 'invalid_package', currency: pricing.currency, pricing };
    return { ...quotePackageSafe(pkg, pricing.currency), currency: pricing.currency, pricing };
  }

  if (input.duration_minutes === undefined) {
    return { ok: false, error: 'invalid_duration', currency: pricing.currency, pricing };
  }
  const q = quoteDuration(pricing.config, input.duration_minutes);
  return { ...q, currency: pricing.currency, pricing };
}

function quotePackageSafe(pkg: PricingPackage, currency: string) {
  return {
    ok: true as const,
    source: 'package' as const,
    package_id: pkg.id,
    duration_minutes: pkg.duration_minutes,
    amount: pkg.price,
    currency,
  };
}

export { computeDurationFromAmount, quoteExtension, computeAmount };
