# CyberDeck — Customer Kiosk Manual (and setup)

The kiosk is the screen a customer sees **on the workstation itself** — no
login, no app install, branded with your business.

## 1. Setup

1. Each workstation has a code (e.g. `A1B2`). The kiosk URL is:

   ```
   https://your-platform.example/ws/A1B2
   ```

2. Open it full-screen on the workstation (F11 / kiosk mode). Bookmark or
   auto-launch it at login.
3. Optional: add to home screen on tablets — the PWA manifest gives it an
   icon and standalone display.

The page resolves the workstation and business branding **server-side**;
unknown or inactive codes show a clean "not available" state.

## 2. Customer flow

1. **Welcome screen** — your business name and welcome message (from
   Settings → Business profile).
2. **Choose duration** — packages (with discount badges) and custom
   durations; prices shown are quoted by the server in real time.
3. **Pay**:
   * **M-Pesa** → enter Safaricom number → PIN prompt on the phone →
     "Check your phone" → session starts automatically once Safaricom
     confirms. Cancel/timeout is reported honestly — no fake success.
   * **Cash at counter** → request number appears; time starts when the
     attendant confirms the cash.
4. **Session view** — big countdown, progress bar, workstation ready
   message. The timer is enforced by the server and the agent (changing the
   device clock does nothing).

## 3. What customers never see

* Other businesses, other workstations, ids, or internal statuses.
* Prices computed on the client — all quoting is server-side.
* Any platform branding — only the café's name, logo, and messages.

## 4. Operator notes

* One live request/session per workstation (enforced in the database).
* If the agent is offline, payments still work; the session starts when the
  agent reconnects and picks up the queued command — the kiosk keeps waiting
  honestly rather than pretending.
* Kiosk payment methods follow the business settings (cash/M-Pesa toggles).
