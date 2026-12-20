/** Human-readable reference generators (unique, non-sequential). */
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous chars

function base32(bytes: number): string {
  const buf = crypto.randomBytes(bytes);
  let out = '';
  for (let i = 0; i < bytes; i++) out += ALPHABET[buf[i] % ALPHABET.length];
  return out;
}

export const newRequestCode = () => `REQ-${base32(6)}`;
export const newPaymentReference = () => `PAY-${Date.now().toString(36).toUpperCase()}-${base32(4)}`;
export const newReceiptNumber = () => {
  const d = new Date();
  const ym = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return `R-${ym}-${base32(5)}`;
};
export const newDevicePublicId = () => `dev_${crypto.randomBytes(16).toString('hex')}`;
export const newIdempotencyKey = () => crypto.randomBytes(16).toString('hex');
