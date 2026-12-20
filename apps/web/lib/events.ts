/**
 * In-process real-time event hub for dashboard live updates (SSE).
 * Any service that mutates tenant state calls publish(); the event stream
 * route fans events out to connected dashboards for that tenant.
 *
 * Multi-node deployments should swap this for Supabase Realtime / Redis
 * pub-sub (see docs/architecture.md) - the interface stays the same.
 */

export interface TenantEvent {
  type:
    | 'workstation_updated' | 'command_updated' | 'request_updated'
    | 'session_updated' | 'payment_updated' | 'notification'
    | 'heartbeat' | 'dashboard';
  tenantId: string;
  payload?: Record<string, unknown>;
  at: string;
}

type Send = (event: TenantEvent) => void;

const subscribers = new Map<string, Set<Send>>();

export function subscribe(tenantId: string, send: Send): () => void {
  let set = subscribers.get(tenantId);
  if (!set) {
    set = new Set();
    subscribers.set(tenantId, set);
  }
  set.add(send);
  return () => {
    set!.delete(send);
    if (set!.size === 0) subscribers.delete(tenantId);
  };
}

export function publish(event: TenantEvent): void {
  const set = subscribers.get(event.tenantId);
  if (!set) return;
  for (const send of set) {
    try {
      send(event);
    } catch {
      // subscriber failure is isolated
    }
  }
}

export function publishTenant(tenantId: string, type: TenantEvent['type'], payload?: Record<string, unknown>): void {
  publish({ type, tenantId, payload, at: new Date().toISOString() });
}

export function subscriberCount(tenantId?: string): number {
  if (tenantId) return subscribers.get(tenantId)?.size ?? 0;
  let n = 0;
  for (const s of subscribers.values()) n += s.size;
  return n;
}
