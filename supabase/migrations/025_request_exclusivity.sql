-- ============================================================================
-- Migration 025: At most one live customer request per workstation.
-- Prevents two concurrent kiosk submissions (or an attendant race) from
-- creating competing pending requests on the same machine.
-- ============================================================================

create unique index if not exists uq_requests_one_live_per_workstation
  on customer_session_requests (workstation_id)
  where status in ('awaiting_payment','awaiting_cash_confirmation','mpesa_pending');

-- Also: only one live payment attempt per request in pending states.
create unique index if not exists uq_payments_pending_per_request
  on payments (request_id)
  where status = 'pending' and request_id is not null;
