# CyberDeck — Deployment Guide

## 1. Requirements

* Node.js ≥ 20, npm ≥ 10
* PostgreSQL 14+ (or use the bundled embedded PostgreSQL — no root needed)
* Linux/macOS/Windows (dev scripts verified on Linux)
* Reverse proxy with TLS in production (Caddy/nginx/Cloudflare)

## 2. Development (this repository)

```bash
npm install
npm run dev          # .env bootstrap + embedded PG + migrations + Next dev (:3000)
npm run seed:demo    # demo tenant (owner/attendant/workstations/live session)
npm run test         # unit + integration suites (needs DB running)
npm run verify:db    # 86 database-level security checks
```

Scripts: `db:start|stop|status`, `migrate`, `migrate:status`, `typecheck`.

### Secure platform admin (only path)

```bash
PROVISION_ADMIN_PASSWORD='<≥12 chars>' \
  npm run provision:admin -- --email=admin@your.domain --name='Platform Admin'
```

Runs outside the web app against `OWNER_DATABASE_URL`; refuses to modify
existing accounts; public signup can never create this role.

## 3. Production

### 3.1 Environment

```bash
cp .env.example .env
# set at minimum:
NODE_ENV=production
APP_URL=https://cyberdeck.example.com
SESSION_SECRET=<32+ random>
LEASE_SIGNING_SECRET=<32+ random>
DEVICE_COMMAND_SECRET_SEED=<32+ random>
PAYMENT_ENCRYPTION_KEY=<32+ random, base64>
MPESA_CALLBACK_BASE_URL=https://cyberdeck.example.com
# point DATABASE_URL at a managed Postgres (role app_api) and
# OWNER_DATABASE_URL at the migration role (never exposed to the app)
```

Missing required secrets **throw at boot** when `NODE_ENV=production`.

### 3.2 Database

```bash
# first deploy / upgrades — checksum-tracked ordered migrations
npm run migrate
npm run verify:db          # must print 86/86 before traffic
npm run provision:admin    # first platform admin
```

Managed Postgres notes: create role `app_api` (no BYPASSRLS), run migrations
as the owner role; migrations are idempotent (`if not exists` / `or replace`)
and safe to re-run.

### 3.3 App

```bash
npm ci
npm run build
npm start                  # next start on :3000 (bind 0.0.0.0)
```

Process manager example (systemd):

```ini
[Unit] Description=CyberDeck web After=network.target postgresql.service
[Service] WorkingDirectory=/opt/cyberdeck EnvironmentFile=/opt/cyberdeck/.env
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -H 0.0.0.0 -p 3000
Restart=always User=cyberdeck
[Install] WantedBy=multi-user.target
```

### 3.4 TLS & callbacks

* Terminate TLS at the proxy; forward `X-Forwarded-For` (used for audit IPs
  and rate limiting).
* `MPESA_CALLBACK_BASE_URL` must be the public HTTPS origin — Daraja reaches
  `/api/payments/mpesa/callback` directly.
* Cookies: `Secure; HttpOnly; SameSite=Lax` (set by Next in production).

### 3.5 Agents

Install per `docs/agents.md` — Linux Python agent (systemd template
`cyberdeck-agent@<user>`), Windows .NET agent (scheduled task at logon).

## 4. Single-node caveats & upgrade path

| Component | Behavior today | Multi-node upgrade |
| --- | --- | --- |
| SSE events | in-process hub | Redis pub/sub or Supabase Realtime (`lib/events.ts` swap) |
| Rate limiting | in-memory sliding window | Redis store |
| Worker | runs in every Next instance; sweeps are idempotent | PostgreSQL advisory-lock leader |
| Uploads | logo stored in DB | object storage + CDN |

## 5. Backup & restore

```bash
pg_dump "$OWNER_DATABASE_URL" -Fc -f cyberdeck.dump   # nightly via cron
pg_restore --clean --if-exists -d cyberdeck cyberdeck.dump
```

Verify restores with `npm run verify:db` (86/86 expected).

## 6. Upgrades

1. `git pull && npm ci && npm run build`
2. `npm run migrate` (new numbered files only — checksums protect history)
3. `npm run verify:db`
4. Restart the app. Agents keep working across app restarts (durable command
   queue + lease re-delivery).

## 7. Production checklist

- [ ] All secrets random, ≥32 chars, stored in env (never in repo)
- [ ] `npm run verify:db` → 86/86 on the target database
- [ ] TLS everywhere; HTTP→HTTPS redirect; HSTS
- [ ] `MPESA_ENV=production` only after sandbox STK success
- [ ] SMTP configured (or documented in-app invite delivery process)
- [ ] Nightly `pg_dump` + restore test
- [ ] Platform admin provisioned via CLI; no shared passwords
- [ ] Workstations run agents under dedicated OS users, config `0600`/DPAPI
