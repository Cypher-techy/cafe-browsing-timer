# CyberDeck — System Architecture

CyberDeck is a multi-tenant SaaS for cyber cafés: owner/attendant RBAC,
workstation monitoring with real remote control, server-authoritative pricing,
cash + M-Pesa (Safaricom Daraja) payments, signed session leases, reports and
audit — with per-tenant branding throughout.

## 1. High-level diagram

```
┌─────────────────────────── Browser (owner / attendant / customer kiosk) ───────────────────────────┐
│  Next.js 15 App Router — server components guard authz; client panels call JSON APIs only          │
└──────────────┬──────────────────────────────────────────────────────────────────┬──────────────────┘
               │ HTTPS (session cookie, x-tenant-id)                             │ HTTPS (kiosk, no login)
               ▼                                                                  ▼
┌────────────────────────────── apps/web (Node 20) ──────────────────────────────────────────────────┐
│  app/api/**        route handlers (zod validation → service layer → RLS-bound SQL)                │
│  services/**       business logic (auth, workstations, requests, payments, sessions, reports…)     │
│  lib/**            db (withContext tx + set_session_context), auth (session JWT), lease (HMAC),    │
│                    commands (HMAC signing), mpesa (Daraja client), events (SSE hub), worker        │
│  instrumentation   starts background worker (expiry sweep, stale-heartbeat sweep) per instance     │
└──────────────┬──────────────────────────────────────────────────────────────────┬──────────────────┘
               │ pg (role app_api — RLS enforced)                                 │ HMAC device protocol
               ▼                                                                  ▼
┌──────────────────────────── PostgreSQL (embedded, port 5433) ────────────────┐  ┌── Workstation agents ──┐
│  schemas: public (tables) + app (SECURITY DEFINER functions, RLS policies)  │  │ Linux  : agents/       │
│  29 ordered migrations, checksum-tracked                                    │  │         linux-python/  │
│  app_api: table grants minus secret columns (auth_users, device secrets,    │  │ Windows: agents/       │
│           payment provider secrets are definer-access-only)                  │  │         windows-csharp/│
└─────────────────────────────────────────────────────────────────────────────┘  └─────────────────────────┘
```

## 2. Tenancy & identity model

* `tenants` = one business (cyber café). Created **only** via
  `app.register_tenant` (SECURITY DEFINER) — public signup can never grant
  `platform_super_admin`; the platform role lives in `platform_admins` and is
  created only by `scripts/provision-admin` (owner-DB connection, CLI-only).
* `tenant_memberships(role ∈ {owner, attendant})` + `permissions jsonb`
  (attendant flags: `approve_cash`, `lock_workstations`, …). Owners hold all
  permissions implicitly.
* Per-tenant branding: `business_profiles` (name, logo, welcome message,
  receipt footer, tax) + `business_settings` (payment methods, self-selection,
  heartbeat thresholds). Consumed by the dashboard shell, the kiosk
  (`/ws/{code}`), printable receipts and reports — **no hardcoded business
  name anywhere in the product**.

### Request context

Every query runs inside `withContext(ctx, fn)`:

1. `BEGIN`
2. `select app.set_session_context(user, tenant, role, workstation)` — sets
   transaction-local `app.*` GUCs that all RLS policies read.
3. `fn(client)` → `COMMIT` (or `ROLLBACK`)

Contexts: `owner | attendant | service | device | kiosk | callback | user | anon`.
RLS policies in `020`/`028` scope rows to `app.current_tenant_id()`, with
narrower rules for device (own workstation), kiosk (own workstation only) and
callback (public M-Pesa ingestion).

## 3. Core flows

### 3.1 Workstation lifecycle

```
owner creates ws (status=locked, code like "A1B2")
  → owner mints one-time install token (sha256 at rest, 30 min TTL)
  → agent POST /api/agent/register (token) → device_public_id + device_secret + lease_key (once)
  → agent heartbeats every N s → server records heartbeat → status derived:
       offline → (live session ? occupied : local locked ? locked : available)
  → no heartbeat for offline_threshold (75 s default) → worker marks offline (unreachable ≠ locked)
```

### 3.2 Session purchase (server-authoritative)

```
kiosk /ws/CODE → resolvePublicWorkstation (definer, whitelisted columns)
  → quote (packages/pricing-engine, tenant pricing rule)  ← client never computes price
  → POST /api/kiosk/requests  {duration, method}
       cash  → status awaiting_cash_confirmation → attendant approves with ACTUAL cash received
               → computeDurationFromAmount(current pricing) decides granted minutes (server-side)
       mpesa → status awaiting_payment → STK push → verified callback only authorizes
  → authorizeSessionForPayment (ONE transaction):
       insert session (authorized) → payments.session_id → request approved
       → workstations.current_session_id → issueLease (HMAC) → queueCommand START_SESSION
       (+ lease) → receipt → audit + notifications
  → agent acks START_SESSION → session active, workstation occupied
```

### 3.3 Enforcement & expiry

* **Lease**: HMAC-SHA256 over canonical JSON with per-device lease key;
  delivered in the START/EXTEND command and re-delivered on every heartbeat
  (reboot recovery). The agent converts remaining wall time into a
  **monotonic deadline** — clock changes cannot extend a session.
* **Server-side expiry**: background worker (started from
  `instrumentation.ts`) sweeps sessions past `expires_at` → terminate +
  `LOCK(session_expired)` command + audit. Agents lock locally even when
  offline (lease expiry is enforced without connectivity).
* **Commands**: durable queue (`workstation_commands`) with seq, TTL,
  attempt count; `queued → delivered (claim) → acknowledged|failed`. Signed
  per-device payloads; honest results only — failures ack as failures.

### 3.4 Payments

* Cash: approval records actual amount; duration derived from pricing engine
  (never client input). Partial minutes floor — never over-grant.
* M-Pesa: Daraja STK Push; `payments.mpesa_checkout_id` unique; callback
  inserts into `mpesa_callback_events` (unique checkout id ⇒ idempotent);
  amount mismatch → payment `failed` + critical security event, **no
  authorization**. Success → same `authorizeSessionForPayment` path as cash.
* Receipts: numbered (`R-YYYYMM-XXXXX`), printable, tenant-branded.

## 4. Realtime & background work

* **SSE hub** (`lib/events.ts`): in-process pub/sub → `/api/events` stream →
  shell refreshes via throttled `router.refresh()`. Documented swap point for
  Redis/Supabase Realtime when scaling to multiple nodes.
* **Worker** (`lib/worker.ts`, per Next instance): session expiry, request
  expiry, stale-heartbeat → offline, notification digest. Single-node design
  documented in `docs/deployment.md` (leader lock upgrade path).

## 5. Repository layout

```
packages/security        scrypt, HS256 sessions, command/lease HMAC, AES-GCM, rate limit
packages/pricing-engine  pure quote/compute/cash functions (12 unit tests)
packages/validation      zod schemas for every API body/query
packages/shared-types    agent protocol + domain types (single source of truth)
apps/web                 Next.js app: UI, API routes, services, lib, worker
supabase/migrations      001→029 ordered SQL (RLS + definer functions + report fns)
scripts                  dev, db (embedded PG), migrate (checksums), verify-db (86 checks),
                         seed:demo, provision:admin, test runner
agents/linux-python      stdlib-only Python agent (verified live in this repo)
agents/windows-csharp    .NET 8 agent source (build documented — no SDK in sandbox)
tests/                   unit (pricing) + integration (9-step E2E against real PG)
docs/                    this file + security, payments, agents, deployment, manuals
```

## 6. Scaling path (documented, not yet required)

| Concern | Today | Upgrade |
| --- | --- | --- |
| SSE fan-out | in-process hub | Redis pub/sub or Supabase Realtime |
| Worker | per instance (sweeps are idempotent) | advisory-lock leader election |
| DB | single embedded Postgres | managed Postgres (same migrations) |
| File storage | in-DB logo (bytea) | S3-compatible bucket + signed URLs |
| Email/SMS | dev-token fallback (documented) | SMTP/transactional provider |
