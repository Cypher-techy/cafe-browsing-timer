/**
 * Central environment access. All secrets are read server-side only.
 */
function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(`Missing required environment variable: ${name}`);
    }
    return fallback ?? '';
  }
  return v;
}

export const env = {
  get databaseUrl() { return required('DATABASE_URL', 'postgresql://app_api@127.0.0.1:5433/cyberdeck'); },
  get sessionSecret() { return required('SESSION_SECRET', 'dev-only-session-secret-change-me-32chars'); },
  get sessionTtlHours() { return parseInt(process.env.SESSION_TTL_HOURS || '12', 10); },
  get sessionCookieName() { return process.env.SESSION_COOKIE_NAME || 'cd_session'; },
  get leaseSigningSecret() { return required('LEASE_SIGNING_SECRET', 'dev-only-lease-secret-change-me-32chars'); },
  get deviceCommandSeed() { return required('DEVICE_COMMAND_SECRET_SEED', 'dev-only-device-seed-change-me-32chars'); },
  get paymentEncryptionKey() { return process.env.PAYMENT_ENCRYPTION_KEY || ''; },
  get mpesaCallbackBaseUrl() { return process.env.MPESA_CALLBACK_BASE_URL || process.env.APP_URL || 'http://localhost:3000'; },
  get appUrl() { return process.env.APP_URL || 'http://localhost:3000'; },
  get platformName() { return process.env.PLATFORM_NAME || 'CyberDeck'; },
  get heartbeatStaleSeconds() { return parseInt(process.env.HEARTBEAT_STALE_SECONDS || '75', 10); },
  get rateLimitEnabled() { return process.env.RATE_LIMIT_ENABLED !== 'false'; },
  get workerEnabled() { return process.env.WORKER_ENABLED !== 'false'; },
  get workerIntervalMs() { return parseInt(process.env.WORKER_INTERVAL_MS || '5000', 10); },
  get isProduction() { return process.env.NODE_ENV === 'production'; },
};
