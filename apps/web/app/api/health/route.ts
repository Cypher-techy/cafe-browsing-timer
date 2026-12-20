import { json } from '@lib/api';
import { getPool } from '@lib/db';
import { subscriberCount } from '@lib/events';

export const dynamic = 'force-dynamic';

export async function GET() {
  const started = Date.now();
  try {
    const res = await getPool().query('select 1 as ok, now() as ts');
    const migrations = await getPool().query(
      'select count(*)::int as n from schema_migrations',
    );
    return json({
      status: 'ok',
      db: 'ok',
      db_latency_ms: Date.now() - started,
      migrations_applied: migrations.rows[0].n,
      sse_subscribers: subscriberCount(),
      time: res.rows[0].ts,
      runtime: 'node',
    });
  } catch (err) {
    return json({ status: 'degraded', db: 'error', error: (err as Error).message }, 503);
  }
}
