import { NextRequest } from 'next/server';
import { requireTenant } from '@lib/auth';
import { subscribe, TenantEvent } from '@lib/events';
import { errorResponse } from '@lib/api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Server-Sent Events stream for live dashboard updates.
 * Client: new EventSource('/api/events/stream')
 */
export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenant(req);
    const encoder = new TextEncoder();

    let cleanup: (() => void) | null = null;
    let heartbeat: NodeJS.Timeout | null = null;
    let closed = false;

    const stream = new ReadableStream({
      start(controller) {
        const send = (event: TenantEvent) => {
          if (closed) return;
          try {
            controller.enqueue(
              encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
            );
          } catch { /* stream closing */ }
        };

        cleanup = subscribe(ctx.tenantId, send);

        // Initial hello + keep-alive comments (proxy-friendly).
        controller.enqueue(
          encoder.encode(`event: hello\ndata: ${JSON.stringify({ tenant: ctx.tenantId, at: Date.now() })}\n\n`),
        );
        heartbeat = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
          } catch { /* closing */ }
        }, 25_000);

        const close = () => {
          if (closed) return;
          closed = true;
          if (heartbeat) clearInterval(heartbeat);
          cleanup?.();
          try { controller.close(); } catch { /* already closed */ }
        };

        req.signal.addEventListener('abort', close);
      },
      cancel() {
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        cleanup?.();
      },
    });

    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
