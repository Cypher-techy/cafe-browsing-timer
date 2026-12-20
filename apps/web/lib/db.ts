/**
 * PostgreSQL access layer.
 *
 * The application connects as the restricted `app_api` role which is subject
 * to Row Level Security on every query. All requests run inside a transaction
 * where app.set_session_context() establishes the verified tenant/user/role
 * boundary BEFORE any data is read or written.
 */
import { Pool, PoolClient, types } from 'pg';
import { env } from './env';

// Return JS numbers for int8 (counts etc.) - safe for our value ranges.
types.setTypeParser(types.builtins.INT8, (v) => parseInt(v, 10));
// numeric -> number (money is within safe integer range after rounding)
types.setTypeParser(types.builtins.NUMERIC, (v) => parseFloat(v));

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: env.databaseUrl,
      max: 12,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      allowExitOnIdle: false,
    });
    pool.on('error', (err) => {
      console.error('[db] pool error', err.message);
    });
  }
  return pool;
}

export type CtxRole =
  | 'user'            // authenticated, tenant not yet selected
  | 'owner'
  | 'attendant'
  | 'service'         // internal background worker / payment services
  | 'device'          // authenticated workstation agent
  | 'kiosk'           // customer workstation UI bound to one workstation
  | 'callback'        // public M-Pesa callback endpoint
  | 'platform_super_admin';

export interface DbContext {
  userId?: string | null;
  tenantId?: string | null;
  role: CtxRole;
  workstationId?: string | null;
}

/**
 * Run `fn` inside a transaction with the given RLS context.
 * The context is transaction-local: it disappears on commit/rollback.
 */
export async function withContext<T>(
  ctx: DbContext,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query('select app.set_session_context($1, $2, $3, $4)', [
      ctx.userId ?? null,
      ctx.tenantId ?? null,
      ctx.role,
      ctx.workstationId ?? null,
    ]);
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Convenience: single query inside a context transaction. */
export async function queryWithContext<T = Record<string, unknown>>(
  ctx: DbContext,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return withContext(ctx, async (c) => {
    const res = await c.query(sql, params);
    return res.rows as T[];
  });
}

/** Read a single row within a context. */
export async function oneWithContext<T = Record<string, unknown>>(
  ctx: DbContext,
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await queryWithContext<T>(ctx, sql, params);
  return rows[0] ?? null;
}

export class NotFoundError extends Error {
  status = 404;
  constructor(msg = 'not_found') { super(msg); }
}
export class ConflictError extends Error {
  status = 409;
  constructor(msg = 'conflict') { super(msg); }
}
export class ForbiddenError extends Error {
  status = 403;
  constructor(msg = 'forbidden') { super(msg); }
}
export class ValidationError extends Error {
  status = 422;
  details?: unknown;
  constructor(msg = 'validation_failed', details?: unknown) { super(msg); this.details = details; }
}
export class UnauthorizedError extends Error {
  status = 401;
  constructor(msg = 'unauthorized') { super(msg); }
}
export class BadRequestError extends Error {
  status = 400;
  constructor(msg = 'bad_request') { super(msg); }
}
