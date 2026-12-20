# CyberDeck — Security Model

Threat model: multi-tenant SaaS holding money (M-Pesa), customer identities
and remote-control power over physical machines. The database is the
security boundary; the application is untrusted relative to it.

## 1. Identity & authentication

* **Password storage**: scrypt (N=2^15 implied by lib, 16-byte random salt,
  per-user), constant-time verify. Server-side only.
* **Sessions**: HS256 JWT cookie (`cd_session`), secret from
  `SESSION_SECRET`, 12 h default TTL. Token `iat` must predate the latest
  password change (`app.session_valid` — SECURITY DEFINER), so password
  changes invalidate outstanding cookies. Login lockout after 8 failures
  (15 min) via `app.record_*_login` (definer — added in migration 027 after
  integration tests proved app_api cannot touch `auth_users`).
* **Platform super admin**: created ONLY by `scripts/provision-admin`
  (connects with `OWNER_DATABASE_URL`, verifies ≥12-char password, refuses to
  modify existing accounts, audits the grant). Public `register_tenant` has no
  code path to `platform_admins` — asserted in E2E-1.
* **Staff invitations**: random 24-byte token, sha256 at rest, 7-day TTL,
  single-use (`accepted_at`), accepted through `app.accept_staff_invitation`
  (definer). The invite link is shown once (email delivery requires SMTP —
  documented).

## 2. Authorization (no client-side boundary)

* Every dashboard server component calls
  `getServerTenantContext({ permission })` → redirects/403 server-side.
* Every API route uses `auth.requireTenant / requireOwner /
  requirePermission` — the sidebar's permission filtering is cosmetic only.
* Attendant flags (`AttendantPermissions`) are checked in the service layer
  (e.g. `approve_cash`, `lock_workstations`) **and** audited on denial.
* Platform admins are never implicit tenant members
  (`requireTenant` membership check).

## 3. Database-level enforcement (RLS)

* Runtime connects as `app_api`. Migration `020`:
  * grants CRUD on all tables, then **revokes** `auth_users`,
    `password_reset_tokens`, `platform_admins`, `workstation_devices`,
    `payment_provider_configs` (secret columns) — access only through
    SECURITY DEFINER functions with whitelisted columns.
  * per-table `tenant_isolation` policies on business tables; specialized
    policies for sessions, commands, heartbeats, payments, audit.
* Context GUCs (`app.tenant_id`, `app.role`, `app.workstation_id`) are set
  transaction-locally — no context ⇒ no rows (verified: 0 payments visible).
* **Device context** may only touch its own workstation's rows; kiosk context
  resolves exactly one workstation; callback context exists only to ingest
  M-Pesa callbacks.
* Migrations `027–029` (found by integration tests): definer accessors for
  device secrets/lease keys and M-Pesa config; device may activate only its
  own session (`028`); `security_events` append-only insert policy (`029`).
* `audit_logs` is append-only (trigger blocks UPDATE/DELETE — verified) and
  RLS-scoped; `schema_migrations` is revoked from `app_api`.

### Verified security assertions (`npm run verify:db` — 86 checks)

* app_api denied: `auth_users.password_hash`,
  `payment_provider_configs.consumer_key_encrypted`,
  `workstation_devices.secret_hash`
* no context ⇒ 0 payments; tenant A/B disjoint; platform admin sees 0 tenant
  payments; audit UPDATE blocked; kiosk can't read other workstations; …

## 4. Money & payment integrity

* Prices come exclusively from `packages/pricing-engine` (pure, unit-tested).
  Client sends desired duration/method; server quotes and re-prices at
  approval time from the current rule.
* Cash approval computes granted minutes from **actual cash received**
  (`computeDurationFromAmount`), floors partial minutes — never over-grants.
* M-Pesa: credentials AES-256-GCM encrypted (`PAYMENT_ENCRYPTION_KEY`),
  never returned by any API, never logged, never embedded in clients.
  Callbacks are idempotent (unique `checkout_request_id`), amount-mismatch →
  payment failed + critical `security_events` row + **no session**.
* STK push initiation ≠ payment: authorization happens only inside
  `processMpesaCallback` success path (or cash approval).
* Receipts are numbered server-side; refunds re-lock the workstation.

## 5. Agent / device protocol

* Registration: one-time install token (sha256 at rest, 30 min, single-use)
  exchanged for `device_public_id` + `device_secret` + `lease_key` — returned
  exactly once, stored `0600` (Python) / DPAPI (Windows).
* Transport auth: `x-device-id` + `x-device-secret` headers (HTTPS in
  production; secrets are random 32-byte).
* Commands: HMAC-SHA256 signed payloads (device secret) with seq + expiry —
  replays outside the window fail verification.
* Session leases: HMAC-SHA256 (lease key) over canonical JSON; agent
  re-verifies on every use and enforces expiry with a **monotonic clock**
  (Python `time.monotonic`, .NET `Stopwatch`) — changing the system clock
  cannot extend paid time.
* Server never marks a workstation online without a heartbeat; offline means
  *unreachable*, not *locked*.

## 6. Secrets & configuration

| Secret | Where | Rotation |
| --- | --- | --- |
| `SESSION_SECRET` | env | restart; invalidates cookies |
| `LEASE_SIGNING_SECRET` | env | restart; agents re-receive leases |
| `DEVICE_COMMAND_SECRET_SEED` | env | restart; command HMAC key derivation |
| `PAYMENT_ENCRYPTION_KEY` | env | re-encrypt configs (script documented) |
| M-Pesa consumer key/secret/passkey | DB, AES-256-GCM | dashboard re-save |
| device secrets/lease keys | DB (hashed + encrypted), agent config | revoke device → re-register |

`.env.example` ships dev-only placeholders; `NODE_ENV=production` makes
missing vars throw. Production checklist in `docs/deployment.md`.

## 7. Input handling & abuse

* Every route validates with zod (`packages/validation`) — types, enums,
  lengths, UUIDs.
* Rate limits: `limit()` per route class (login, register, agent heartbeat,
  kiosk) with in-memory sliding window; documented upgrade to Redis for
  multi-node.
* Kiosk endpoints expose whitelisted columns only (definer
  `app.public_workstation_info`) — no ids/secrets leak to unauthenticated
  callers beyond opaque request references.
* SQL: parameterized everywhere; dynamic fragments only from closed enums.
* XSS: React escaping; no `dangerouslySetInnerHTML`; CSP-friendly markup.
* CSRF: same-site cookie + JSON content-type API (no form POSTs state-changing
  cross-origin); Origin checked by Next server actions where used.

## 8. Audit & monitoring

* `audit()` (definer) records: auth events, registrations, approvals,
  terminations, command issues, config changes, refunds, denials — append-only.
* `security_events`: callback mismatches, device revocations, anomalies —
  append-only insert (`029`).
* Notifications surface critical events to owner/attendant in-app (SSE).

## 9. Known limitations (explicit)

* Single-node SSE + rate-limit + worker memory (upgrade path in
  `docs/architecture.md §6`).
* Email/SMS delivery not wired (SMTP env documented); invite/reset links are
  surfaced in-app/API responses in development mode only.
* Android "app experience" is delivered as an installable PWA (manifest,
  icons, offline shell) — a native APK build needs the Android SDK, which is
  unavailable in this environment (documented, not claimed as shipped).
* Windows agent compiles on .NET 8 SDK machines only (source + docs here).
