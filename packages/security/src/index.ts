/**
 * @cyberdeck/security
 * Cryptographic primitives shared by the web backend and scripts:
 * - scrypt password hashing
 * - HMAC-SHA256 signed session tokens (JWT-style)
 * - command / session-lease signatures
 * - AES-256-GCM secret encryption for payment credentials
 *
 * No external dependencies - node:crypto only.
 */
import crypto from 'node:crypto';

// ---------------------------------------------------------------------------
// Passwords (scrypt)
// ---------------------------------------------------------------------------
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
export const PASSWORD_ALGO = `scrypt:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}`;

export function hashPassword(password: string): { hash: string; salt: string } {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('password_too_short');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = scrypt(password, salt);
  return { hash, salt };
}

function scrypt(password: string, saltHex: string): string {
  const salt = Buffer.from(saltHex, 'hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024,
  });
  return derived.toString('hex');
}

export function verifyPassword(password: string, hash: string, saltHex: string): boolean {
  try {
    const candidate = Buffer.from(scrypt(password, saltHex), 'hex');
    const expected = Buffer.from(hash, 'hex');
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Signed session tokens (JWT HS256, hand-rolled to avoid dependencies)
// ---------------------------------------------------------------------------
export interface SessionClaims {
  sub: string;          // auth user id
  typ: 'user';
  iat: number;
  exp: number;
  jti: string;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function hmac(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

export function signSessionToken(
  userId: string,
  secret: string,
  ttlSeconds: number,
): { token: string; claims: SessionClaims } {
  const now = Math.floor(Date.now() / 1000);
  const claims: SessionClaims = {
    sub: userId,
    typ: 'user',
    iat: now,
    exp: now + ttlSeconds,
    jti: crypto.randomBytes(8).toString('hex'),
  };
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify(claims));
  const sig = hmac(secret, `${header}.${payload}`).toString('base64url');
  return { token: `${header}.${payload}.${sig}`, claims };
}

export function verifySessionToken(token: string, secret: string): SessionClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expected = hmac(secret, `${header}.${payload}`).toString('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as SessionClaims;
    if (claims.typ !== 'user') return null;
    if (typeof claims.exp !== 'number' || claims.exp < Math.floor(Date.now() / 1000)) return null;
    if (!claims.sub) return null;
    return claims;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Generic HMAC helpers (device auth, tokens, idempotency)
// ---------------------------------------------------------------------------
export function hmacHex(key: string | Buffer, data: string): string {
  return hmac(key, data).toString('hex');
}

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    if (ba.length !== bb.length || ba.length === 0) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Workstation command signatures
// A device secret is held by the agent; the server keeps an encrypted copy
// (see migration 007) so it can sign outbound commands.
// canonical = command_id|workstation_id|type|seq|expires_at_iso
// ---------------------------------------------------------------------------
export function signCommand(
  deviceSecret: string,
  fields: { commandId: string; workstationId: string; type: string; seq: number | string; expiresAt: string },
): string {
  const canonical = [
    fields.commandId, fields.workstationId, fields.type,
    String(fields.seq), fields.expiresAt,
  ].join('|');
  return hmacHex(deviceSecret, canonical);
}

export function verifyCommand(
  deviceSecret: string,
  fields: { commandId: string; workstationId: string; type: string; seq: number | string; expiresAt: string },
  signature: string,
): boolean {
  return constantTimeEqualHex(signCommand(deviceSecret, fields), signature);
}

// ---------------------------------------------------------------------------
// Session leases
// lease_key is issued to the device once at registration. The agent enforces
// expiry with a MONOTONIC clock (never the wall clock the customer controls).
// canonical = session_id|workstation_id|tenant_id|issued_at_iso|expires_at_iso
// ---------------------------------------------------------------------------
export interface LeasePayload {
  session_id: string;
  workstation_id: string;
  tenant_id: string;
  issued_at: string;
  expires_at: string;
  permissions?: Record<string, unknown>;
}

export function signLease(leaseKey: string, lease: LeasePayload): string {
  const canonical = [
    lease.session_id, lease.workstation_id, lease.tenant_id,
    lease.issued_at, lease.expires_at,
  ].join('|');
  return hmacHex(leaseKey, canonical);
}

export function verifyLease(leaseKey: string, lease: LeasePayload, signature: string): boolean {
  return constantTimeEqualHex(signLease(leaseKey, lease), signature);
}

// ---------------------------------------------------------------------------
// AES-256-GCM secret encryption (M-Pesa credentials, device key material)
// key: base64-encoded 32 bytes (PAYMENT_ENCRYPTION_KEY / derived device seed)
// ---------------------------------------------------------------------------
function keyFromBase64(keyB64: string): Buffer {
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) throw new Error('encryption_key_must_be_32_bytes');
  return key;
}

export function encryptSecret(keyB64: string, plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFromBase64(keyB64), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString('base64');
}

export function decryptSecret(keyB64: string, blobB64: string): string {
  const buf = Buffer.from(blobB64, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ct = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFromBase64(keyB64), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

/** Derive a stable per-device secret from the platform seed + public id. */
export function deriveDeviceSecret(seed: string, devicePublicId: string): string {
  return hmacHex(seed, `device-secret:${devicePublicId}`);
}

// ---------------------------------------------------------------------------
// Rate limiting (in-memory token bucket; single-process)
// ---------------------------------------------------------------------------
interface Bucket { tokens: number; last: number }
const buckets = new Map<string, Bucket>();

export function rateLimit(key: string, capacity: number, refillPerSec: number): boolean {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b) {
    b = { tokens: capacity, last: now };
    buckets.set(key, b);
  }
  const elapsed = (now - b.last) / 1000;
  b.tokens = Math.min(capacity, b.tokens + elapsed * refillPerSec);
  b.last = now;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}
