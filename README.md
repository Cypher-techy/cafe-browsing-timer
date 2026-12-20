# CyberDeck — Universal Cyber Café Management & Workstation Control Platform

Commercial-grade, multi-tenant SaaS for cyber cafés: owner/attendant RBAC,
live workstation monitoring with **real** remote lock/unlock command queues,
native agents (Python/Linux, C#/Windows), signed session leases enforced on
monotonic clocks, server-authoritative pricing, cash approval workflow,
Safaricom Daraja M-Pesa STK Push with idempotent callbacks, receipts,
reports, notifications, append-only audit — all under **per-tenant
branding** (no hardcoded business identity anywhere).

## Quick start

```bash
npm install
npm run dev              # embedded PostgreSQL + migrations + Next.js → http://localhost:3000
npm run seed:demo        # demo café: owner@demo.cyberdeck.dev / DemoPass123!
npm run test             # 12 pricing unit tests + 9 end-to-end integration tests
npm run verify:db        # 86 database-level security checks
```

Platform super admin (CLI-only path — public signup can never create one):

```bash
PROVISION_ADMIN_PASSWORD='<≥12 chars>' npm run provision:admin -- --email=admin@your.domain
```

## Documentation

| Doc | Contents |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | System design, tenancy, flows, scaling path |
| [docs/security.md](docs/security.md) | AuthN/AuthZ, RLS, secrets, audit, verified assertions |
| [docs/payments.md](docs/payments.md) | Cash approval + M-Pesa Daraja lifecycle |
| [docs/agents.md](docs/agents.md) | Agent protocol, leases, honest capabilities |
| [docs/deployment.md](docs/deployment.md) | Dev + production deployment, backup, upgrades |
| [docs/user-manual-owner.md](docs/user-manual-owner.md) | Owner manual |
| [docs/user-manual-attendant.md](docs/user-manual-attendant.md) | Attendant manual |
| [docs/user-manual-kiosk.md](docs/user-manual-kiosk.md) | Customer kiosk manual |
| [IMPLEMENTATION_REPORT.md](IMPLEMENTATION_REPORT.md) | What was built, verified, and bounded |

## Repository

```
packages/          security · pricing-engine · validation · shared-types
apps/web/          Next.js 15 app (UI + API + services + worker)
supabase/migrations  ordered SQL 001→029 (RLS + SECURITY DEFINER + reports)
scripts/           dev · db · migrate · verify-db · seed · provision · tests
agents/            linux-python (verified live) · windows-csharp (source)
tests/             unit + integration (real PostgreSQL)
docs/              architecture · security · payments · agents · deployment · manuals
```

## Verification status

* `npm run verify:db` → **86/86**
* `npm test` → **21/21** (12 pricing + 9 E2E integration)
* `npx tsc --noEmit` → 0 errors · `next build` → production build passes
* Python agent smoke-tested live: register → heartbeat → claim → execute → ack

Environment limits are documented honestly (no .NET SDK, no Android SDK, no
live Daraja merchant credentials in this sandbox) — see IMPLEMENTATION_REPORT.md.
