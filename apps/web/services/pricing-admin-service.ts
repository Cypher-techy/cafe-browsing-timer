/**
 * Pricing configuration (owner) + M-Pesa provider config (owner).
 * Secrets are encrypted with PAYMENT_ENCRYPTION_KEY before storage and are
 * NEVER returned by any API - only masked status flags.
 */
import { encryptSecret } from '@cyberdeck/security';
import { withContext, NotFoundError, ForbiddenError, BadRequestError } from '@lib/db';
import { audit } from '@lib/audit';
import { env } from '@lib/env';
import type { TenantContext } from '@lib/auth';

export async function getPricing(ctx: TenantContext) {
  return withContext(ctx.db, async (c) => {
    const rule = await c.query(
      `select r.*, p.name as plan_name, p.id as plan_id
         from pricing_rules r join pricing_plans p on p.id = r.plan_id
        where r.tenant_id = $1 and r.is_active limit 1`,
      [ctx.tenantId],
    );
    const pkgs = await c.query(
      `select * from pricing_packages where tenant_id = $1 order by sort_order, price`,
      [ctx.tenantId],
    );
    return { rule: rule.rows[0] ?? null, packages: pkgs.rows };
  });
}

export async function updatePricingRule(ctx: TenantContext, input: Record<string, unknown>) {
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');
  const row = await withContext(ctx.db, async (c) => {
    const rule = await c.query(
      `select id from pricing_rules where tenant_id = $1 and is_active limit 1 for update`,
      [ctx.tenantId],
    );
    if (!rule.rowCount) throw new NotFoundError('pricing_not_configured');
    const res = await c.query(
      `update pricing_rules set
         billing_method = $2,
         hourly_rate = $3,
         per_minute_rate = $4,
         session_rate = $5,
         minimum_minutes = $6,
         maximum_minutes = $7,
         increment_minutes = $8,
         rounding_policy = $9,
         minimum_charge = $10,
         allow_custom_duration = $11,
         allow_customer_self_selection = $12,
         updated_by = $13
       where id = $1 and tenant_id = $14
       returning *`,
      [
        rule.rows[0].id,
        input.billing_method ?? 'hourly',
        Number(input.hourly_rate ?? 0),
        Number(input.per_minute_rate ?? 0),
        Number(input.session_rate ?? 0),
        Number(input.minimum_minutes ?? 10),
        Number(input.maximum_minutes ?? 480),
        Number(input.increment_minutes ?? 5),
        input.rounding_policy ?? 'up',
        Number(input.minimum_charge ?? 0),
        input.allow_custom_duration !== false,
        input.allow_customer_self_selection !== false,
        ctx.user.id, ctx.tenantId,
      ],
    );
    if (Number(res.rows[0].maximum_minutes) <= Number(res.rows[0].minimum_minutes)) {
      throw new BadRequestError('maximum_must_exceed_minimum');
    }
    return res.rows[0];
  });
  await audit({
    tenantId: ctx.tenantId, action: 'pricing.update', entityType: 'pricing_rule',
    entityId: row.id, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { hourly_rate: row.hourly_rate, billing_method: row.billing_method },
  });
  return row;
}

export async function createPackage(ctx: TenantContext, input: { name: string; duration_minutes: number; price: number; sort_order?: number }) {
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');
  const row = await withContext(ctx.db, (c) =>
    c.query(
      `insert into pricing_packages (tenant_id, name, duration_minutes, price, sort_order)
       values ($1,$2,$3,$4,$5) returning *`,
      [ctx.tenantId, input.name, input.duration_minutes, input.price, input.sort_order ?? 0],
    ).then((r) => r.rows[0]),
  );
  await audit({
    tenantId: ctx.tenantId, action: 'pricing.package_create', entityType: 'pricing_package',
    entityId: row.id, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { name: input.name, price: input.price },
  });
  return row;
}

export async function deletePackage(ctx: TenantContext, packageId: string) {
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');
  await withContext(ctx.db, (c) =>
    c.query(`delete from pricing_packages where id = $1 and tenant_id = $2`, [packageId, ctx.tenantId]),
  );
  await audit({
    tenantId: ctx.tenantId, action: 'pricing.package_delete', entityType: 'pricing_package',
    entityId: packageId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
  });
  return { ok: true };
}

// --- M-Pesa provider configuration -------------------------------------------

export interface MaskedMpesaConfig {
  environment: string;
  account_reference: string | null;
  callback_url: string | null;
  is_active: boolean;
  configured: boolean;
  configured_at: string | null;
}

export async function getMpesaConfig(ctx: TenantContext): Promise<MaskedMpesaConfig | null> {
  // Secret columns are revoked from app_api; the definer accessor returns a
  // masked view (ciphertexts are ignored here and never leave the server).
  const rows = await withContext(ctx.db, (c) =>
    c.query(`select app.get_mpesa_config($1) as cfg`, [ctx.tenantId]),
  );
  const cfg = rows.rows[0]?.cfg as Record<string, any> | undefined;
  if (!cfg) return null;
  return {
    environment: cfg.environment,
    account_reference: cfg.account_reference,
    callback_url: cfg.callback_url,
    is_active: cfg.is_active,
    configured: cfg.configured,
    configured_at: cfg.configured_at,
  };
}

export async function saveMpesaConfig(
  ctx: TenantContext,
  input: {
    environment: 'sandbox' | 'production';
    consumer_key: string;
    consumer_secret: string;
    shortcode: string;
    passkey: string;
    callback_url: string;
    account_reference: string;
    is_active: boolean;
  },
) {
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');
  if (!env.paymentEncryptionKey) {
    throw new BadRequestError('server_encryption_key_not_configured');
  }
  const key = env.paymentEncryptionKey;
  const row = await withContext(ctx.db, async (c) => {
    // Ciphertexts go through the SECURITY DEFINER writer (insert/update
    // privileges on payment_provider_configs were revoked in 020).
    await c.query(
      `select app.save_mpesa_config($1, $2, $3::bytea, $4::bytea, $5::bytea, $6::bytea, $7, $8, $9, $10)`,
      [
        ctx.tenantId, input.environment,
        Buffer.from(encryptSecret(key, input.consumer_key), 'base64'),
        Buffer.from(encryptSecret(key, input.consumer_secret), 'base64'),
        Buffer.from(encryptSecret(key, input.shortcode), 'base64'),
        Buffer.from(encryptSecret(key, input.passkey), 'base64'),
        input.callback_url, input.account_reference, input.is_active, ctx.user.id,
      ],
    );
    const after = await c.query(`select app.get_mpesa_config($1) as cfg`, [ctx.tenantId]);
    const cfg = after.rows[0]?.cfg ?? {};
    return {
      tenant_id: ctx.tenantId,
      environment: cfg.environment ?? input.environment,
      account_reference: cfg.account_reference ?? input.account_reference,
      callback_url: cfg.callback_url ?? input.callback_url,
      is_active: cfg.is_active ?? input.is_active,
      configured_at: cfg.configured_at ?? null,
    };
  });

  await audit({
    tenantId: ctx.tenantId, action: 'payment.mpesa_config_update',
    entityType: 'payment_provider_config', entityId: ctx.tenantId,
    actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    // Never log secret values.
    metadata: { environment: input.environment, is_active: input.is_active, account_reference: input.account_reference },
  });
  return row;
}
