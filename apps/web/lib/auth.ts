/**
 * Authentication & authorization: signed session cookies, tenant membership
 * resolution, role/permission guards. Every guard runs SERVER-SIDE; hiding
 * buttons in the UI is never the security boundary.
 */
import { NextResponse } from 'next/server';
import type { RequestLike } from './server';
import { signSessionToken, verifySessionToken } from '@cyberdeck/security';
import { env } from './env';
import {
  withContext, UnauthorizedError, ForbiddenError, DbContext,
} from './db';

export interface SessionUser {
  id: string;
  iat: number;
  fullName: string;
  platformRole: string | null;
}

export interface TenantContext {
  user: SessionUser;
  tenantId: string;
  role: 'owner' | 'attendant';
  permissions: Record<string, boolean>;
  db: DbContext; // ready-to-use RLS context
}

// Short-lived cache of session validity checks (single-process).
const validityCache = new Map<string, { valid: boolean; exp: number }>();

async function isSessionValid(userId: string, iat: number): Promise<boolean> {
  const key = `${userId}:${iat}`;
  const hit = validityCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.valid;
  const rows = await withContext({ role: 'service' }, (c) =>
    c.query('select app.session_valid($1, $2) as valid', [userId, iat]),
  );
  const valid = Boolean(rows.rows[0]?.valid);
  validityCache.set(key, { valid, exp: Date.now() + 30_000 });
  if (validityCache.size > 5000) {
    for (const [k, v] of validityCache) if (v.exp < Date.now()) validityCache.delete(k);
  }
  return valid;
}

export function invalidateValidityCache(userId?: string): void {
  if (userId) {
    for (const k of validityCache.keys()) if (k.startsWith(`${userId}:`)) validityCache.delete(k);
  } else {
    validityCache.clear();
  }
}

export function issueSession(userId: string): string {
  const { token } = signSessionToken(userId, env.sessionSecret, env.sessionTtlHours * 3600);
  return token;
}

export function setAuthCookies(res: NextResponse, token: string, tenantId?: string): void {
  const maxAge = env.sessionTtlHours * 3600;
  res.cookies.set(env.sessionCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProduction,
    path: '/',
    maxAge,
  });
  if (tenantId) {
    res.cookies.set('cd_tenant', tenantId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.isProduction,
      path: '/',
      maxAge,
    });
  }
}

export function clearAuthCookies(res: NextResponse): void {
  res.cookies.set(env.sessionCookieName, '', { path: '/', maxAge: 0 });
  res.cookies.set('cd_tenant', '', { path: '/', maxAge: 0 });
}

export async function getSession(req: RequestLike): Promise<SessionUser | null> {
  const token = req.cookies.get(env.sessionCookieName)?.value;
  if (!token) return null;
  const claims = verifySessionToken(token, env.sessionSecret);
  if (!claims) return null;
  if (!(await isSessionValid(claims.sub, claims.iat))) return null;

  const rows = await withContext({ role: 'service' }, (c) =>
    c.query(
      `select p.id, p.full_name, app.get_platform_role(p.id) as platform_role
         from profiles p where p.id = $1`,
      [claims.sub],
    ),
  );
  const row = rows.rows[0];
  if (!row) return null;
  return {
    id: row.id as string,
    iat: claims.iat,
    fullName: row.full_name as string,
    platformRole: (row.platform_role as string) ?? null,
  };
}

export async function requireSession(req: RequestLike): Promise<SessionUser> {
  const user = await getSession(req);
  if (!user) throw new UnauthorizedError();
  return user;
}

export interface MembershipRow {
  tenant_id: string;
  role: 'owner' | 'attendant';
  status: string;
  permissions: Record<string, boolean>;
}

export async function getMemberships(userId: string): Promise<MembershipRow[]> {
  return withContext({ role: 'user', userId }, (c) =>
    c.query(
      `select tenant_id, role, status, permissions
         from tenant_memberships
        where user_id = $1 and status = 'active'`,
      [userId]),
  ).then((r) => r.rows as MembershipRow[]);
}

function pickTenantId(req: RequestLike, explicit?: string | null): string | null {
  return (
    explicit ||
    req.headers.get('x-tenant-id') ||
    req.cookies.get('cd_tenant')?.value ||
    null
  );
}

/**
 * Resolve the tenant context for the current session.
 * - platform admins may pass a tenant id explicitly for platform operations
 *   (but business financial endpoints never accept that path).
 */
export async function requireTenant(
  req: RequestLike,
  opts: { tenantId?: string | null; permission?: string } = {},
): Promise<TenantContext> {
  const user = await requireSession(req);
  const tenantId = pickTenantId(req, opts.tenantId);
  if (!tenantId) throw new ForbiddenError('tenant_required');

  const memberships = await getMemberships(user.id);
  const membership = memberships.find((m) => m.tenant_id === tenantId);
  if (!membership) {
    // Platform admins are NOT implicitly tenant members.
    throw new ForbiddenError('not_a_member_of_tenant');
  }

  const permissions = membership.permissions || {};
  if (opts.permission && membership.role !== 'owner' && !permissions[opts.permission]) {
    throw new ForbiddenError('missing_permission');
  }

  return {
    user,
    tenantId,
    role: membership.role,
    permissions,
    db: { userId: user.id, tenantId, role: membership.role },
  };
}

export async function requireOwner(req: RequestLike, tenantId?: string | null): Promise<TenantContext> {
  const ctx = await requireTenant(req, { tenantId });
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');
  return ctx;
}

export async function requirePermission(
  ctx: TenantContext,
  permission: string,
): Promise<void> {
  if (ctx.role === 'owner') return;
  if (!ctx.permissions[permission]) throw new ForbiddenError('missing_permission');
}

export async function requirePlatformAdmin(req: RequestLike): Promise<SessionUser> {
  const user = await requireSession(req);
  if (user.platformRole !== 'platform_super_admin') {
    throw new ForbiddenError('platform_admin_only');
  }
  return user;
}

/** Database context for service/background work on a specific tenant. */
export function serviceContext(tenantId?: string): DbContext {
  return { role: 'service', tenantId: tenantId ?? null };
}
