# CyberDeck — Payments (Cash + M-Pesa Daraja)

Two payment methods, one authorization path: **money verified → session
authorized → lease issued → device command**. Nothing else unlocks a
workstation.

## 1. Cash flow (actual-cash → server-calculated duration)

```
customer picks duration on kiosk → request created (awaiting_cash_confirmation)
attendant sees request → "Approve cash" modal
   → enters ACTUAL amount received (may differ from quote)
   → server: computeDurationFromAmount(current pricing rule) → granted minutes
      (rounding policy + increment grid + minimum charge — floors, never over-grants)
   → payments row (method=cash, status=successful, handled_by=attendant)
   → authorizeSessionForPayment (same tx as M-Pesa success)
   → receipt (R-YYYYMM-XXXXX) + audit + SSE notification
```

* Wrong/insufficient amounts are rejected (`amount_too_small` etc.) — the
  attendant cannot grant time the customer didn't pay for.
* Attendant needs the `approve_cash` permission; owner always has it.
* Approval is idempotent: row lock + status check → `already_approved` on
  double-click races (unique index `uq_payments_pending_per_request` and the
  live-request index in `025` protect the DB side).

## 2. M-Pesa (Safaricom Daraja Buy Goods / STK Push)

### Configuration (owner)

Dashboard → **Settings → M-Pesa** (`/dashboard/settings/payments`):

* Daraja **consumer key, consumer secret, short code, passkey**, callback
  URL, account reference, sandbox/production, active toggle.
* Secrets are AES-256-GCM encrypted with `PAYMENT_ENCRYPTION_KEY` before
  storage (`app.save_mpesa_config`, definer — `payment_provider_configs`
  secret columns are revoked from the app role).
* Read-back is masked: the API returns `configured: true/false` only — never
  the secrets, not even to the owner.
* Validation: missing `PAYMENT_ENCRYPTION_KEY` → clear error; inactive or
  unconfigured → kiosk hides M-Pesa, API returns `mpesa_not_configured`.

### Payment sequence

```
kiosk enters phone → POST /api/kiosk/requests (method=mpesa)
  → request awaiting_payment (+ optional immediate STK initiation)
  → POST initiateMpesaPayment:
       re-quotes from current pricing (server-side)
       OAuth token (Daraja) → STK Push request → checkout_request_id stored
       payment row: status=pending, mpesa_checkout_id=...
  → customer enters M-Pesa PIN on the handset
  → Safaricom → POST /api/payments/mpesa/callback (public, role=callback)
```

### Callback rules (`processMpesaCallback`)

| Situation | Result |
| --- | --- |
| Duplicate `checkout_request_id` | `duplicate` — no state change (unique index on `mpesa_callback_events`) |
| No matching payment | `unmatched` — recorded, audited, no side effects |
| `ResultCode=0`, amount matches | payment `successful` → **`authorizeSessionForPayment`** (session + lease + START_SESSION + receipt) |
| `ResultCode=0`, **amount mismatch** | payment `failed`, request `failed`, **critical `security_events`**, NO authorization |
| `ResultCode=1032` (cancelled) | payment `cancelled`, request `failed`, customer notification |
| `ResultCode=1037` (timeout) | payment `failed`, request `failed`, notification |

**STK initiation is never treated as payment.** Authorization happens only on
a verified success callback whose amount matches the payment record.

### Idempotency & races

* Callback event insert is the idempotency gate (23505 → `duplicate`).
* Payment row is locked `FOR UPDATE` during processing; a payment already
  `successful` re-return `duplicate`.
* Session creation inside `authorizeSessionForPayment` hits
  `live-session-per-workstation` unique index → `workstation_busy` instead of
  double-booking.
* `payment_attempts` records every provider interaction (initiated/success/
  failed/cancelled/timeout) with `on conflict (checkout_request_id) where … do
  nothing` (partial unique index predicate — fixed after integration tests).

## 3. Refunds

* Owner-only (`requestRefund`): marks payment `refunded`, records a
  `refunds` row, issues `LOCK(refund)` to the workstation, notifies,
  audits. Financial reports count refunds separately (`docs` report CSVs
  include refunded rows).

## 4. Receipts

* Created in the same transaction as authorization (cash or M-Pesa).
* Printable page `/dashboard/receipt/{id}`: tenant logo/name/location/tax
  number/footer — branding only, no platform identity.
* `print_receipts` permission gates attendant access.

## 5. Reporting

* `app.report_financial / report_workstations / report_staff` (migration 019)
  aggregate real rows: gross/cash/mpesa, pending/failed counts, per-day and
  per-method rows, utilization, expiry counts, staff activity.
* CSV exports via authenticated API (`format=csv`), RFC-4180 escaping.
* Raw transaction export for accountants (`/api/reports/payments-export`).

## 6. Environment & go-live checklist

```env
PAYMENT_ENCRYPTION_KEY=<32+ random bytes, base64>   # required for M-Pesa save
MPESA_CALLBACK_BASE_URL=https://your.domain         # must be public HTTPS for Daraja
MPESA_ENV=sandbox|production
```

1. Create `.env` from `.env.example`, set the key.
2. Buy Goods Till/Paybill approved for Buy Goods (Daraja portal).
3. Fill consumer key/secret, shortcode, passkey, callback URL → Save → toggle
   Active.
4. Run a **sandbox** STK push end-to-end (Daraja sandbox credentials) before
   switching `MPESA_ENV=production`.

*Integration structure + config UI + validation are implemented and tested;
live Daraja traffic requires real credentials — not claimable as operational
until a merchant account is configured (per project constraints).*
