/**
 * Background worker: session expiry, request expiry, offline detection,
 * command expiry, heartbeat pruning. Runs inside the Next.js server process
 * (started from instrumentation.ts).
 *
 * All work happens with the restricted `service` RLS role, scoped per tenant.
 */
import { withContext } from './db';
import { queueCommand } from './commands';
import { publishTenant } from './events';
import { env } from './env';

let timer: NodeJS.Timeout | null = null;
let running = false;

async function expireSessions(tenantId: string): Promise<void> {
  await withContext({ role: 'service', tenantId }, async (c) => {
    const due = await c.query(
      `select id, workstation_id, started_at, expires_at, approved_duration_minutes
         from browsing_sessions
        where tenant_id = $1
          and status in ('authorized','active')
          and expires_at is not null
          and expires_at <= now()
        for update`,
      [tenantId],
    );

    for (const s of due.rows) {
      await c.query(
        `update browsing_sessions
            set status = 'expired', ended_at = now(), end_reason = 'lease_expired'
          where id = $1`,
        [s.id],
      );
      await c.query(
        `update workstations set current_session_id = null, status = 'locked'
          where id = $1 and current_session_id = $2`,
        [s.workstation_id, s.id],
      );
      await c.query(
        `insert into workstation_events (tenant_id, workstation_id, event_type, severity, message, payload)
         values ($1, $2, 'session_expired', 'warning', 'Browsing session expired - workstation locked',
                 $3::jsonb)`,
        [tenantId, s.workstation_id, JSON.stringify({ session_id: s.id })],
      );
      await c.query(
        `select app.notify($1, 'session_expired', 'Session expired',
                           'A browsing session ended and the workstation was locked.',
                           'warning', 'session', $2::text, $3::jsonb, '{owner,attendant}')`,
        [tenantId, s.id, JSON.stringify({ workstation_id: s.workstation_id })],
      );
      try {
        await queueCommand(c, {
          tenantId,
          workstationId: s.workstation_id,
          type: 'LOCK',
          payload: { reason: 'session_expired', session_id: s.id },
          issuedByRole: 'service',
          ttlSeconds: 300,
        });
      } catch (err) {
        // Device may be unregistered/offline: the lock intent stays recorded
        // via the event; the agent locks locally when its lease expires.
        console.warn('[worker] could not queue lock for expired session:', (err as Error).message);
      }
      publishTenant(tenantId, 'session_updated', { session_id: s.id, status: 'expired' });
    }
  });
}

async function expireRequests(tenantId: string): Promise<void> {
  await withContext({ role: 'service', tenantId }, async (c) => {
    const due = await c.query(
      `select id, workstation_id, payment_method, status
         from customer_session_requests
        where tenant_id = $1
          and status in ('awaiting_payment','awaiting_cash_confirmation','mpesa_pending')
          and expires_at <= now()
        for update`,
      [tenantId],
    );
    for (const r of due.rows) {
      await c.query(
        `update customer_session_requests set status = 'expired', updated_at = now() where id = $1`,
        [r.id],
      );
      if (r.status === 'mpesa_pending') {
        // Abandon any pending payment for this request (STK push timed out).
        await c.query(
          `update payments set status = 'cancelled', updated_at = now()
            where request_id = $1 and status = 'pending'`,
          [r.id],
        );
        await c.query(
          `insert into payment_attempts (tenant_id, payment_id, attempt_type, provider, status, error_message)
           select tenant_id, id, 'callback', 'mpesa_daraja', 'timeout', 'STK push expired without callback'
             from payments where request_id = $1 and status = 'cancelled'
            limit 1`,
          [r.id],
        );
      }
      publishTenant(tenantId, 'request_updated', { request_id: r.id, status: 'expired' });
    }
  });
}

async function expireCommands(tenantId: string): Promise<void> {
  await withContext({ role: 'service', tenantId }, async (c) => {
    await c.query(
      `update workstation_commands
          set status = 'expired', error_message = coalesce(error_message, 'command expired before delivery')
        where tenant_id = $1 and status = 'queued' and expires_at <= now()`,
      [tenantId],
    );
    // delivered but never acknowledged -> surface as failed for investigation
    await c.query(
      `update workstation_commands
          set status = 'failed', error_message = 'acknowledgement timeout'
        where tenant_id = $1 and status = 'delivered'
          and delivered_at < now() - interval '10 minutes'`,
      [tenantId],
    );
  });
}

async function reconcileOffline(tenantId: string): Promise<void> {
  await withContext({ role: 'service', tenantId }, async (c) => {
    await c.query('select app.mark_stale_workstations_offline()');
  });
}

async function pruneData(tenantId: string): Promise<void> {
  await withContext({ role: 'service', tenantId }, async (c) => {
    await c.query('select app.prune_heartbeats(7)');
  });
}

export async function runWorkerOnce(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const { getPool } = await import('./db');
    const tenants = await getPool().query(
      `select id from tenants where status = 'active' limit 500`,
    );
    for (const t of tenants.rows) {
      const tenantId = t.id as string;
      try {
        await expireSessions(tenantId);
        await expireRequests(tenantId);
        await expireCommands(tenantId);
        await reconcileOffline(tenantId);
      } catch (err) {
        console.error('[worker] tenant job failed', tenantId, (err as Error).message);
      }
    }
    // Occasional maintenance (every ~100 ticks)
    if (Math.random() < 0.01) {
      for (const t of tenants.rows) {
        await pruneData(t.id as string).catch(() => {});
      }
    }
  } finally {
    running = false;
  }
}

export function startWorker(): void {
  if (timer || !env.workerEnabled) return;
  console.log(`[worker] starting (interval ${env.workerIntervalMs}ms)`);
  timer = setInterval(() => {
    runWorkerOnce().catch((err) => console.error('[worker] run failed', err));
  }, env.workerIntervalMs);
  // first run shortly after boot
  setTimeout(() => runWorkerOnce().catch(() => {}), 3000);
}

export function stopWorker(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
