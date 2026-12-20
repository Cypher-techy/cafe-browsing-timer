# CyberDeck — Owner Manual

Everything in this manual is tenant-branded with **your** business name and
logo (Settings). The platform identity never appears on customer-facing
surfaces.

## 1. Getting started

1. **Register** at `/register` → you become the owner of your business
   workspace.
2. **Settings → Business profile**: name, logo, location, phone, welcome
   message (kiosk headline), receipt footer, tax settings.
3. **Settings → Operational settings**: payment methods, self-service
   durations, heartbeat/offline thresholds, complimentary extensions.
4. **Pricing** (`/dashboard/pricing`): hourly / per-minute / flat session,
   increments, rounding, minimum charge, fixed packages. Every customer quote
   and cash approval uses these rules server-side — changes apply instantly.
5. **M-Pesa** (`/dashboard/settings/payments`): Daraja credentials
   (encrypted, never displayed), callback URL, activation. See
   `docs/payments.md` for go-live steps.

## 2. Workstations (`/dashboard/workstations`)

* **Add workstation** → code (e.g. `A1B2`) + name + OS.
* **Register device** → one-time install token → run it on the machine
  (`docs/agents.md`). Status stays *locked* until the agent heartbeats —
  CyberDeck never shows a machine as online without proof of life.
* Tiles show: status color (green available / amber occupied / blue locked /
  grey offline / violet maintenance), pending requests, live countdown,
  reachability, pending command count.
* **Commands**: Lock, Unlock, Maintenance, Emergency **Lock all** (skips
  maintenance, terminates live sessions, honestly reports unreachable
  machines). Requires confirmation when enabled in settings.
* **Revoke device** decommissions an agent permanently (it can never
  authenticate again).

## 3. Requests & sessions

* **Requests** (`/dashboard/requests`): live customer intents. Cash ones
  show *Approve cash* — enter the **actual amount received**; the server
  decides the granted duration from your pricing (partial minutes are
  floored — customers can never receive time they didn't pay for).
* **Sessions** (`/dashboard/sessions`): live countdowns; extend (paid —
  priced by the server — or complimentary if you allow it), pause/resume,
  terminate. Every action is audited and pushes a command to the agent.

## 4. Money (`/dashboard/payments`, `/dashboard/receipt/[id]`)

* Filter by status/method/date, export CSV, open printable branded receipts,
  issue refunds (workstation re-locks automatically).
* M-Pesa callbacks are verified: duplicates ignored, amount mismatches fail
  the payment and raise a critical security event — never a fake success.

## 5. Team (`/dashboard/staff`)

* Invite attendants (one-time link), toggle their permission flags
  (approve cash, lock/unlock, terminate, receipts, reports…), suspend or
  reactivate. You can never lose ownership; attendants can never gain it.

## 6. Reports (`/dashboard/reports`)

* Financial summary (gross/cash/M-Pesa, pending/failed), workstation
  utilization (sessions, hours, expiry counts, revenue), staff activity —
  date-range selectable, CSV exports for accountants.

## 7. Operations

* **Notifications** (`/dashboard/notifications`): requests, payment
  results, workstation offline alerts — live via SSE.
* **Audit logs** (`/dashboard/audit`): append-only trail of every sensitive
  action (who, what, when, outcome, IP). Cannot be edited — not even by you.
* **Overview** (`/dashboard`): today's revenue, active sessions, online
  machines, pending requests.

## 8. Pricing safety rules (built in)

* Duration selections snap to your increment grid (e.g. 47 → 45 min).
* Cash approvals floor to whole billable units — never over-grant.
* Minimum charge and minimum/maximum duration are enforced server-side.
* Extensions snap **up** to the next increment (7 → 10 min) so payments are
  never short.
