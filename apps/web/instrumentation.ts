/**
 * Next.js instrumentation hook: starts the background worker exactly once
 * per server process (dev and production).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startWorker } = await import('./lib/worker');
    startWorker();
  }
}
