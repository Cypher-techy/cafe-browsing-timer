/**
 * Server-component context helper: lets dashboard pages build the same
 * tenant context as API routes using next/headers cookies.
 */
import { cookies, headers } from 'next/headers';
import { getMemberships, requireSession, type TenantContext, type SessionUser } from './auth';
import { ForbiddenError, UnauthorizedError } from './db';

export interface RequestLike {
  cookies: { get(name: string): { value: string } | undefined };
  headers: { get(name: string): string | null };
  url?: string;
}

/** Build a RequestLike from next/headers (for server components). */
export async function headersRequest(): Promise<RequestLike> {
  const [c, h] = await Promise.all([cookies(), headers()]);
  return {
    cookies: { get: (name: string) => c.get(name) },
    headers: { get: (name: string) => h.get(name) },
  };
}

export async function getServerTenantContext(
  opts: { tenantId?: string | null; permission?: string } = {},
): Promise<TenantContext> {
  const req = await headersRequest();
  const { requireTenant } = await import('./auth');
  try {
    return await requireTenant(req as any, opts);
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      // Server components cannot redirect from here; rethrow as redirect-ish
      // error handled by the page's error boundary / layout redirect.
      throw err;
    }
    throw err;
  }
}

export async function getServerSession(): Promise<SessionUser | null> {
  try {
    const req = await headersRequest();
    const { getSession } = await import('./auth');
    return await getSession(req as any);
  } catch {
    return null;
  }
}
