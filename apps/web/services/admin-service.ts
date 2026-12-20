/**
 * Platform administration + tenant profile/settings services.
 * Platform super admins manage the DIRECTORY of businesses; they do NOT get
 * implicit access to business financials (enforced by RLS policies).
 */
import { withContext, NotFoundError, ForbiddenError } from '@lib/db';
import { audit } from '@lib/audit';
import { publishTenant } from '@lib/events';
import type { TenantContext } from '@lib/auth';
import type { SessionUser } from '@lib/auth';

// --- Platform admin ----------------------------------------------------------

export async function platformOverview() {
  return withContext({ role: 'platform_super_admin' }, async (c) => {
    const tenants = await c.query(
      `select status, count(*)::int as n from tenants group by status`,
    );
    const users = await c.query(`select count(*)::int as n from profiles`);
    const workstations = await c.query(
      `select count(*)::int as n from workstations where deleted_at is null`,
    );
    const revenue = await c.query(
      `select coalesce(sum(amount),0) as gross, count(*)::int as n
         from payments where status = 'successful'`,
    );
    const recent = await c.query(
      `select id, name, slug, status, verification_status, created_at
         from tenants order by created_at desc limit 10`,
    );
    return {
      tenants: Object.fromEntries(tenants.rows.map((r) => [r.status, r.n])),
      total_tenants: tenants.rows.reduce((a, r) => a + r.n, 0),
      total_users: users.rows[0].n,
      total_workstations: workstations.rows[0].n,
      platform_gross: revenue.rows[0].gross,
      platform_payments: revenue.rows[0].n,
      recent_tenants: recent.rows,
    };
  });
}

export async function listTenants(filters: { status?: string; search?: string } = {}) {
  return withContext({ role: 'platform_super_admin' }, async (c) => {
    const params: unknown[] = [];
    const where: string[] = ['1=1'];
    if (filters.status && filters.status !== 'all') {
      params.push(filters.status); where.push(`t.status = $${params.length}`);
    }
    if (filters.search) {
      params.push(`%${filters.search}%`);
      where.push(`(t.name ilike $${params.length} or t.slug ilike $${params.length})`);
    }
    const res = await c.query(
      `select t.id, t.name, t.slug, t.category, t.status, t.verification_status,
              t.created_at,
              (select count(*)::int from workstations w where w.tenant_id = t.id and w.deleted_at is null) as workstations,
              (select count(*)::int from tenant_memberships m where m.tenant_id = t.id and m.status='active') as members,
              sp.code as plan_code, ts.status as subscription_status, ts.trial_ends_at
         from tenants t
         left join tenant_subscriptions ts on ts.tenant_id = t.id
         left join subscription_plans sp on sp.id = ts.plan_id
        where ${where.join(' and ')}
        order by t.created_at desc limit 200`,
      params,
    );
    return res.rows;
  });
}

export async function setTenantStatus(
  admin: SessionUser,
  tenantId: string,
  input: { status: string; reason?: string },
) {
  const row = await withContext({ userId: admin.id, role: 'platform_super_admin' }, async (c) => {
    const t = await c.query(
      `update tenants set status = $2, suspended_reason = $3 where id = $1
        returning id, name, status`,
      [tenantId, input.status, input.reason ?? null],
    );
    if (!t.rowCount) throw new NotFoundError('tenant_not_found');
    await c.query(
      `select app.audit($1, 'platform.tenant_status', 'tenant', $2::text,
                        jsonb_build_object('status', $3::text, 'reason', $4::text),
                        'success', $5, 'platform_admin', $6, null)`,
      [tenantId, tenantId, input.status, input.reason ?? null, admin.id, admin.fullName],
    );
    if (input.status === 'suspended' || input.status === 'disabled') {
      await c.query(
        `select app.notify($1, 'security_alert', 'Account status changed',
                           'Your business account status is now: ' || $2, 'warning',
                           'tenant', $1::text, '{}'::jsonb, '{owner}')`,
        [tenantId, input.status],
      );
    }
    return t.rows[0];
  });
  publishTenant(tenantId, 'dashboard', { kind: 'tenant_status' });
  return row;
}

export async function listPlans() {
  return withContext({ role: 'platform_super_admin' }, (c) =>
    c.query(`select * from subscription_plans order by sort_order`).then((r) => r.rows),
  );
}

export async function getPlatformSettings() {
  return withContext({ role: 'platform_super_admin' }, (c) =>
    c.query(`select key, value, description, updated_at from platform_settings order by key`)
      .then((r) => r.rows),
  );
}

export async function updatePlatformSetting(
  admin: SessionUser,
  key: string,
  value: Record<string, unknown>,
) {
  return withContext({ userId: admin.id, role: 'platform_super_admin' }, async (c) => {
    const res = await c.query(
      `update platform_settings set value = $2::jsonb, updated_at = now(), updated_by = $3
        where key = $1 returning key, value`,
      [key, JSON.stringify(value), admin.id],
    );
    if (!res.rowCount) throw new NotFoundError('setting_not_found');
    await c.query(
      `select app.audit(null, 'platform.setting_update', 'platform_setting', $1,
                        $2::jsonb, 'success', $3, 'platform_admin', $4, null)`,
      [key, JSON.stringify(value), admin.id, admin.fullName],
    );
    return res.rows[0];
  });
}

// --- Tenant profile & settings ----------------------------------------------

export async function getBusinessProfile(ctx: TenantContext) {
  const rows = await withContext(ctx.db, (c) =>
    c.query(
      `select tenant_id, business_name, description, logo_mime,
              physical_location, phone, email, website, currency, receipt_footer,
              welcome_message, tax_enabled, tax_rate, tax_number, registration_number,
              (logo is not null) as has_logo, updated_at
         from business_profiles where tenant_id = $1`,
      [ctx.tenantId],
    ),
  );
  if (!rows.rowCount) throw new NotFoundError('profile_not_found');
  return rows.rows[0];
}

export async function updateBusinessProfile(
  ctx: TenantContext,
  input: Record<string, unknown>,
) {
  const row = await withContext(ctx.db, async (c) => {
    const res = await c.query(
      `update business_profiles set
         business_name = $2,
         description = $3,
         physical_location = $4,
         phone = $5,
         email = $6,
         website = $7,
         currency = $8,
         receipt_footer = $9,
         welcome_message = $10,
         tax_enabled = $11,
         tax_rate = $12,
         tax_number = $13,
         registration_number = $14,
         updated_by = $15
       where tenant_id = $1
       returning tenant_id, business_name, currency, updated_at`,
      [
        ctx.tenantId,
        input.business_name, input.description ?? null, input.physical_location ?? null,
        input.phone ?? null, input.email ?? null, input.website ?? null,
        input.currency ?? 'KES', input.receipt_footer ?? null, input.welcome_message ?? null,
        Boolean(input.tax_enabled), Number(input.tax_rate ?? 0),
        input.tax_number ?? null, input.registration_number ?? null, ctx.user.id,
      ],
    );
    if (!res.rowCount) throw new NotFoundError('profile_not_found');
    // Keep tenants.name in sync for directory display.
    await c.query(`update tenants set name = $2 where id = $1`, [ctx.tenantId, input.business_name]);
    return res.rows[0];
  });
  await audit({
    tenantId: ctx.tenantId, action: 'business.profile_update', entityType: 'business_profile',
    entityId: ctx.tenantId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { business_name: input.business_name },
  });
  publishTenant(ctx.tenantId, 'dashboard', { kind: 'profile_updated' });
  return row;
}

export async function saveBusinessLogo(ctx: TenantContext, buf: Buffer, mime: string) {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(mime)) {
    throw new ForbiddenError('unsupported_logo_type');
  }
  if (buf.length > 2 * 1024 * 1024) throw new ForbiddenError('logo_too_large');
  await withContext(ctx.db, (c) =>
    c.query(
      `update business_profiles set logo = $2, logo_mime = $3, updated_by = $4
        where tenant_id = $1`,
      [ctx.tenantId, buf, mime, ctx.user.id],
    ),
  );
  await audit({
    tenantId: ctx.tenantId, action: 'business.logo_update', entityType: 'business_profile',
    entityId: ctx.tenantId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { bytes: buf.length, mime },
  });
  return { ok: true };
}

export async function getBusinessLogo(tenantId: string): Promise<{ buf: Buffer; mime: string } | null> {
  const rows = await withContext({ role: 'service', tenantId }, (c) =>
    c.query(`select logo, logo_mime from business_profiles where tenant_id = $1`, [tenantId]),
  );
  const r = rows.rows[0];
  if (!r?.logo) return null;
  return { buf: r.logo as Buffer, mime: (r.logo_mime as string) ?? 'image/png' };
}

export async function getBusinessSettings(ctx: TenantContext) {
  const rows = await withContext(ctx.db, (c) =>
    c.query(`select * from business_settings where tenant_id = $1`, [ctx.tenantId]),
  );
  if (!rows.rowCount) throw new NotFoundError('settings_not_found');
  return rows.rows[0];
}

export async function updateBusinessSettings(ctx: TenantContext, input: Record<string, unknown>) {
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');
  const row = await withContext(ctx.db, async (c) => {
    const res = await c.query(
      `update business_settings set
         timezone = $2,
         heartbeat_interval_seconds = $3,
         offline_threshold_seconds = $4,
         allow_customer_self_selection = $5,
         allow_cash_payments = $6,
         allow_mpesa_payments = $7,
         session_extension_allowed = $8,
         complimentary_extensions_allowed = $9,
         request_expiry_minutes = $10,
         emergency_lock_requires_confirm = $11,
         receipt_format = $12,
         workstation_grid_view = $13,
         updated_by = $14
       where tenant_id = $1 returning *`,
      [
        ctx.tenantId,
        input.timezone ?? 'Africa/Nairobi',
        Number(input.heartbeat_interval_seconds ?? 20),
        Number(input.offline_threshold_seconds ?? 75),
        input.allow_customer_self_selection !== false,
        input.allow_cash_payments !== false,
        input.allow_mpesa_payments === true,
        input.session_extension_allowed !== false,
        input.complimentary_extensions_allowed === true,
        Number(input.request_expiry_minutes ?? 15),
        input.emergency_lock_requires_confirm !== false,
        input.receipt_format ?? 'A5',
        input.workstation_grid_view ?? 'grid',
        ctx.user.id,
      ],
    );
    return res.rows[0];
  });
  await audit({
    tenantId: ctx.tenantId, action: 'business.settings_update', entityType: 'business_settings',
    entityId: ctx.tenantId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
  });
  return row;
}
