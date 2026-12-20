# CyberDeck — Attendant Manual

You sign in with the invite link your owner sent (one-time acceptance), then
`/login` thereafter. You see only what your permissions allow — the sidebar
hides what you can't use, and the server enforces it regardless.

## 1. Your permissions

| Flag | Unlocks |
| --- | --- |
| `view_workstations` | workstation grid |
| `register_requests` | handle customer requests |
| `approve_cash` | **Approve cash** (enter actual amount received) |
| `start_sessions` / `extend_sessions` / `terminate_sessions` | session control |
| `lock_workstations` / `unlock_workstations` | remote lock/unlock, maintenance |
| `print_receipts` | receipts |
| `view_transactions` | payments list |
| `view_reports` | reports page |
| `request_maintenance` | maintenance requests |

If something is missing, ask your owner (Staff → Permissions).

## 2. Typical shift

1. **Watch the grid** (`/dashboard/workstations`) — live statuses update
   automatically (no refresh needed).
2. **Customer walks in** → they either order on the workstation's kiosk
   screen (cash or M-Pesa) or tell you directly → you create the request if
   your owner enabled attendant-side ordering.
3. **Cash payment** → Requests → *Approve cash* → enter the **actual amount**
   the customer handed you. The server converts it to time using the
   business pricing (you can't type a duration — that's intentional).
   The workstation unlocks as soon as the agent confirms.
4. **Time's nearly up** → Sessions → *Extend*: paid (collect cash first) or
   complimentary if your owner allows it.
5. **Trouble** → Lock the machine, Terminate the session, or send it to
   maintenance — each action asks for confirmation and is logged under your
   name in the audit trail.
6. **Receipts** → Payments → open receipt → Print (branded with the
   business's logo and details).

## 3. M-Pesa payments

Customers pay on the kiosk: they enter their number, get the Safaricom PIN
prompt, and the session starts **automatically after Safaricom confirms the
money**. If it fails or they cancel, the kiosk says so — you'll see the
failed payment in Transactions. Never tell a customer to "try again on the
dashboard"; the kiosk handles retries.

## 4. What you cannot do (by design)

* Change pricing, branding, settings, or staff permissions (owner only).
* Grant time without money unless complimentary extensions are enabled.
* See other businesses' data — your login is bound to this café only.
* Every approval you make is attributed to you in the append-only audit log.

## 5. Troubleshooting

| Seen | What it means | What to do |
| --- | --- | --- |
| Workstation **grey/offline** | agent not reporting (network or PC off) | check the machine; it shows *unreachable*, not locked |
| **session_authorized_no_device** event | payment approved but agent didn't pick up the command | wait for reconnect (command is queued) or restart the agent |
| Kiosk: *attendant required* | self-selection disabled for non-cash | take the order yourself or use cash |
| Kiosk: *M-Pesa not set up* | owner hasn't configured Daraja | collect cash or ask the owner |
