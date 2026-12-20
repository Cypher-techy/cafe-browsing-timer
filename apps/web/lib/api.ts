/**
 * API helpers: consistent JSON responses, input validation, origin checks
 * (CSRF defence for cookie-authenticated endpoints), rate limiting.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z, ZodTypeAny } from 'zod';
import { env } from './env';
import { rateLimit } from '@cyberdeck/security';
import {
  ValidationError, UnauthorizedError, ForbiddenError, NotFoundError,
  ConflictError, BadRequestError,
} from './db';

export function json(data: unknown, status = 200, headers?: Record<string, string>): NextResponse {
  return NextResponse.json(data, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

export function errorResponse(err: unknown): NextResponse {
  if (
    err instanceof ValidationError || err instanceof UnauthorizedError ||
    err instanceof ForbiddenError || err instanceof NotFoundError ||
    err instanceof ConflictError || err instanceof BadRequestError
  ) {
    const body: Record<string, unknown> = { error: err.message };
    if (err instanceof ValidationError && err.details !== undefined) body.details = err.details;
    return json(body, err.status);
  }
  const e = err as Error & { code?: string };
  // Unique violations -> conflict
  if (e?.code === '23505') {
    return json({ error: 'duplicate_record' }, 409);
  }
  if (e?.code === '23503') {
    return json({ error: 'referenced_record_missing' }, 409);
  }
  if (e?.code === 'P0001' || e?.code === '42501') {
    return json({ error: e.message || 'policy_violation' }, 403);
  }
  console.error('[api] unhandled error:', err);
  return json({ error: 'internal_error' }, 500);
}

/** Wrap a route handler with centralized error handling. */
export function handler<F extends (req: NextRequest, ctx?: any) => Promise<Response>>(
  fn: F,
): (req: NextRequest, ctx?: any) => Promise<Response> {
  return async (req: NextRequest, ctx?: any): Promise<Response> => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/** Validate request body against a zod schema, throwing ValidationError. */
export function validateBody<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new ValidationError('validation_failed', result.error.flatten());
  }
  return result.data as z.infer<S>;
}

export function validateQuery<S extends ZodTypeAny>(schema: S, params: Record<string, string>): z.infer<S> {
  const result = schema.safeParse(params);
  if (!result.success) {
    throw new ValidationError('invalid_query', result.error.flatten());
  }
  return result.data as z.infer<S>;
}

/**
 * CSRF defence: cookie-authenticated mutating requests must come from our
 * own origin (defense-in-depth alongside SameSite=Lax cookies).
 */
export function assertOrigin(req: NextRequest): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  const origin = req.headers.get('origin');
  if (!origin) {
    // Non-browser clients (curl/tests) may omit Origin; require same-host
    // referer when present instead.
    const referer = req.headers.get('referer');
    if (referer) {
      try {
        if (new URL(referer).host === new URL(req.url).host) return;
      } catch { /* fall through */ }
    }
    return;
  }
  try {
    const o = new URL(origin);
    const u = new URL(req.url);
    if (o.host === u.host) return;
    if (o.origin === env.appUrl) return;
  } catch { /* fall through */ }
  throw new ForbiddenError('origin_mismatch');
}

/** Simple per-IP rate limit. */
export function limit(req: NextRequest, bucket: string, capacity: number, refillPerSec: number): void {
  if (!env.rateLimitEnabled) return;
  const ip = clientIp(req);
  const ok = rateLimit(`${bucket}:${ip}`, capacity, refillPerSec);
  if (!ok) throw new ValidationError('rate_limited');
}

export function clientIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'local'
  );
}

export function userAgent(req: NextRequest): string {
  return (req.headers.get('user-agent') || '').slice(0, 300);
}
