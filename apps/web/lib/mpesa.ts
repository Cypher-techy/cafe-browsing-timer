/**
 * Safaricom Daraja (M-Pesa) STK Push integration.
 *
 * Real HTTP calls to Daraja. Nothing here fabricates a successful payment:
 * a session is only authorized from a VERIFIED success callback that passes
 * the validation in services/payment-service.ts.
 *
 * Per-tenant credentials are AES-256-GCM encrypted at rest; this module is
 * the only place they are decrypted, server-side.
 */
import { decryptSecret } from '@cyberdeck/security';
import { env } from './env';

export interface MpesaConfig {
  environment: 'sandbox' | 'production';
  consumer_key: string;
  consumer_secret: string;
  shortcode: string;
  passkey: string;
  callback_url: string;
  account_reference: string;
}

export class MpesaError extends Error {
  status: number;
  detail?: unknown;
  constructor(message: string, status = 502, detail?: unknown) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

const BASE_URLS = {
  sandbox: 'https://sandbox.safaricom.co.ke',
  production: 'https://api.safaricom.co.ke',
} as const;

/** Decrypt a payment_provider_configs row into an MpesaConfig (server only). */
export function decryptMpesaConfig(row: {
  environment: string;
  consumer_key_encrypted: Buffer | string | null;
  consumer_secret_encrypted: Buffer | string | null;
  shortcode_encrypted: Buffer | string | null;
  passkey_encrypted: Buffer | string | null;
  callback_url: string | null;
  account_reference: string | null;
}): MpesaConfig {
  if (!env.paymentEncryptionKey) {
    throw new MpesaError('mpesa_encryption_key_not_configured', 503);
  }
  const dec = (v: Buffer | string | null): string => {
    if (!v) throw new MpesaError('mpesa_not_configured', 503);
    const b64 = Buffer.isBuffer(v) ? v.toString('base64') : String(v);
    return decryptSecret(env.paymentEncryptionKey, b64);
  };
  return {
    environment: row.environment === 'production' ? 'production' : 'sandbox',
    consumer_key: dec(row.consumer_key_encrypted),
    consumer_secret: dec(row.consumer_secret_encrypted),
    shortcode: dec(row.shortcode_encrypted),
    passkey: dec(row.passkey_encrypted),
    callback_url: row.callback_url ?? '',
    account_reference: row.account_reference ?? 'CYBERDECK',
  };
}

// In-memory OAuth token cache: { key -> { token, expiresAt } }
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export async function getAccessToken(cfg: MpesaConfig): Promise<string> {
  const cacheKey = `${cfg.environment}:${cfg.consumer_key}`;
  const hit = tokenCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token;

  const base = BASE_URLS[cfg.environment];
  const res = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, {
    method: 'GET',
    headers: {
      Authorization: `Basic ${Buffer.from(`${cfg.consumer_key}:${cfg.consumer_secret}`).toString('base64')}`,
    },
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new MpesaError('daraja_oauth_failed', 502, { status: res.status, body: text.slice(0, 500) });
  }
  const data = (await res.json()) as { access_token: string; expires_in: string };
  const ttlMs = (parseInt(data.expires_in, 10) || 3540) * 1000;
  tokenCache.set(cacheKey, { token: data.access_token, expiresAt: Date.now() + ttlMs });
  return data.access_token;
}

/** Nairobi timestamp: YYYYMMDDHHmmss */
export function nairobiTimestamp(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}${get('month')}${get('day')}${get('hour')}${get('minute')}${get('second')}`;
}

export interface StkPushInput {
  phone: string;          // 2547XXXXXXXX
  amount: number;         // whole shillings
  accountReference: string;
  transactionDesc: string;
  callbackUrl: string;
}

export interface StkPushResult {
  CheckoutRequestID: string;
  MerchantRequestID: string;
  ResponseCode: string;
  ResponseDescription: string;
  CustomerMessage: string;
}

/** Initiate an STK Push. SUCCESS HERE IS NOT PROOF OF PAYMENT. */
export async function initiateStkPush(cfg: MpesaConfig, input: StkPushInput): Promise<StkPushResult> {
  const token = await getAccessToken(cfg);
  const base = BASE_URLS[cfg.environment];
  const timestamp = nairobiTimestamp();
  const password = Buffer.from(`${cfg.shortcode}${cfg.passkey}${timestamp}`).toString('base64');

  // Daraja expects 2547XXXXXXXX
  const phone = input.phone.startsWith('+')
    ? input.phone.slice(1)
    : input.phone.startsWith('0')
      ? `254${input.phone.slice(1)}`
      : input.phone;

  const res = await fetch(`${base}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: cfg.shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: Math.max(1, Math.floor(input.amount)),
      PartyA: phone,
      PartyB: cfg.shortcode,
      PhoneNumber: phone,
      CallBackURL: input.callbackUrl,
      AccountReference: input.accountReference.slice(0, 12),
      TransactionDesc: input.transactionDesc.slice(0, 13),
    }),
    cache: 'no-store',
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || data.ResponseCode !== '0') {
    throw new MpesaError('stk_push_failed', 502, data);
  }
  return {
    CheckoutRequestID: String(data.CheckoutRequestID ?? ''),
    MerchantRequestID: String(data.MerchantRequestID ?? ''),
    ResponseCode: String(data.ResponseCode ?? ''),
    ResponseDescription: String(data.ResponseDescription ?? ''),
    CustomerMessage: String(data.CustomerMessage ?? ''),
  };
}

// --- Callback parsing --------------------------------------------------------
export interface ParsedCallback {
  checkout_request_id: string;
  merchant_request_id: string;
  result_code: number;
  result_description: string;
  receipt_number: string | null;
  amount: number | null;
  phone: string | null;
}

/**
 * Parse the Daraja STK callback envelope. Throws on structurally invalid
 * payloads (the endpoint records them as callback_invalid security events).
 */
export function parseStkCallback(raw: unknown): ParsedCallback {
  const body = raw as {
    Body?: {
      stkCallback?: {
        MerchantRequestID?: string;
        CheckoutRequestID?: string;
        ResultCode?: number;
        ResultDesc?: string;
        CallbackMetadata?: { Item?: Array<{ Name?: string; Value?: string | number }> };
      };
    };
  };
  const cb = body?.Body?.stkCallback;
  if (!cb?.CheckoutRequestID || typeof cb.ResultCode !== 'number') {
    throw new MpesaError('invalid_callback_structure', 400);
  }
  const items = cb.CallbackMetadata?.Item ?? [];
  const pick = (name: string): string | null => {
    const v = items.find((i) => i.Name === name)?.Value;
    return v === undefined || v === null ? null : String(v);
  };
  const amountRaw = items.find((i) => i.Name === 'Amount')?.Value;
  return {
    checkout_request_id: cb.CheckoutRequestID,
    merchant_request_id: cb.MerchantRequestID ?? '',
    result_code: cb.ResultCode,
    result_description: cb.ResultDesc ?? '',
    receipt_number: pick('MpesaReceiptNumber'),
    amount: amountRaw !== undefined && amountRaw !== null ? Number(amountRaw) : null,
    phone: pick('PhoneNumber'),
  };
}

export function normalizePhone(phone: string): string {
  const p = phone.replace(/\s+/g, '');
  if (p.startsWith('+254')) return p.slice(1);
  if (p.startsWith('254')) return p;
  if (p.startsWith('0')) return `254${p.slice(1)}`;
  return p;
}
