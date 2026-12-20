-- ============================================================================
-- Migration 019: Reporting Functions
-- All report data is aggregated from real records. Functions are SECURITY
-- INVOKER so Row Level Security applies to the caller's tenant context.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Dashboard overview (single call for the owner/attendant home screen).
-- ----------------------------------------------------------------------------
create or replace function app.dashboard_overview()
returns jsonb
language sql
stable
security invoker
set search_path = public, app
as $$
  with t as (select app.current_tenant_id() as tid),
  ws as (
    select count(*) as total,
           count(*) filter (where status = 'available') as available,
           count(*) filter (where status = 'occupied') as occupied,
           count(*) filter (where status = 'locked') as locked,
           count(*) filter (where status = 'offline') as offline,
           count(*) filter (where status = 'maintenance') as maintenance
      from workstations w, t
     where w.tenant_id = t.tid and w.deleted_at is null
  ),
  sess as (
    select count(*) filter (where s.status = 'active') as active_sessions
      from browsing_sessions s, t
     where s.tenant_id = t.tid
  ),
  req as (
    select count(*) filter (where r.status = 'awaiting_cash_confirmation') as pending_cash,
           count(*) filter (where r.status = 'mpesa_pending') as pending_mpesa,
           count(*) filter (where r.status = 'awaiting_payment') as pending_customer,
           count(*) filter (where r.status in ('awaiting_payment','awaiting_cash_confirmation','mpesa_pending')) as pending_total
      from customer_session_requests r, t
     where r.tenant_id = t.tid
  ),
  rev as (
    select
      coalesce(sum(p.amount) filter (where p.status = 'successful' and p.created_at >= date_trunc('day', now())), 0) as today_total,
      coalesce(sum(p.amount) filter (where p.status = 'successful' and p.method = 'cash' and p.created_at >= date_trunc('day', now())), 0) as today_cash,
      coalesce(sum(p.amount) filter (where p.status = 'successful' and p.method = 'mpesa' and p.created_at >= date_trunc('day', now())), 0) as today_mpesa,
      count(*) filter (where p.status = 'successful' and p.created_at >= date_trunc('day', now())) as today_count,
      count(*) filter (where p.status = 'pending') as pending_payments
     from payments p, t
     where p.tenant_id = t.tid
  ),
  staff as (
    select count(*) filter (where m.role = 'attendant' and m.status = 'active') as active_attendants
      from tenant_memberships m, t
     where m.tenant_id = t.tid
  ),
  events as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', e.id, 'workstation_id', e.workstation_id, 'event_type', e.event_type,
             'severity', e.severity, 'message', e.message, 'created_at', e.created_at)
           order by e.created_at desc), '[]'::jsonb) as recent
      from (select * from workstation_events e, t where e.tenant_id = t.tid
             order by e.created_at desc limit 10) e
  )
  select jsonb_build_object(
    'workstations', ws,
    'sessions', sess,
    'requests', req,
    'revenue', rev,
    'staff', staff,
    'recent_events', events.recent
  )
  from ws, sess, req, rev, staff, events;
$$;

-- ----------------------------------------------------------------------------
-- Financial report with date range + filters.
-- ----------------------------------------------------------------------------
create or replace function app.report_financial(
  p_from timestamptz default date_trunc('day', now()),
  p_to   timestamptz default now() + interval '1 day',
  p_method text default null
)
returns table (
  day               date,
  method            text,
  successful_count   bigint,
  successful_amount  numeric,
  pending_count      bigint,
  pending_amount     numeric,
  failed_count       bigint,
  refunded_amount    numeric
)
language sql
stable
security invoker
set search_path = public, app
as $$
  select
    date_trunc('day', p.created_at)::date as day,
    p.method,
    count(*) filter (where p.status = 'successful') as successful_count,
    coalesce(sum(p.amount) filter (where p.status = 'successful'), 0) as successful_amount,
    count(*) filter (where p.status = 'pending') as pending_count,
    coalesce(sum(p.amount) filter (where p.status = 'pending'), 0) as pending_amount,
    count(*) filter (where p.status in ('failed','cancelled')) as failed_count,
    coalesce(sum(r.amount) filter (where r.status = 'completed'), 0) as refunded_amount
  from payments p
  left join refunds r on r.payment_id = p.id
  where p.tenant_id = app.current_tenant_id()
    and p.created_at >= p_from and p.created_at < p_to
    and (p_method is null or p.method = p_method)
  group by 1, 2
  order by 1 desc, 2;
$$;

-- ----------------------------------------------------------------------------
-- Workstation utilization report.
-- ----------------------------------------------------------------------------
create or replace function app.report_workstations(
  p_from timestamptz default now() - interval '7 days',
  p_to   timestamptz default now()
)
returns table (
  workstation_id    uuid,
  code              text,
  name              text,
  operating_system  text,
  total_sessions    bigint,
  total_minutes     bigint,
  avg_minutes       numeric,
  expired_sessions  bigint,
  revenue           numeric,
  heartbeats        bigint,
  last_heartbeat_at timestamptz
)
language sql
stable
security invoker
set search_path = public, app
as $$
  select
    w.id, w.code, w.name, w.operating_system,
    count(s.id) as total_sessions,
    coalesce(sum(s.approved_duration_minutes), 0) as total_minutes,
    coalesce(round(avg(s.approved_duration_minutes)), 0) as avg_minutes,
    count(s.id) filter (where s.status = 'expired') as expired_sessions,
    coalesce(sum(p.amount) filter (where p.status = 'successful'), 0) as revenue,
    count(h.id) as heartbeats,
    max(w.last_heartbeat_at) as last_heartbeat_at
  from workstations w
  left join browsing_sessions s
    on s.workstation_id = w.id and s.created_at between p_from and p_to
  left join payments p on p.session_id = s.id
  left join workstation_heartbeats h
    on h.workstation_id = w.id and h.received_at between p_from and p_to
  where w.tenant_id = app.current_tenant_id() and w.deleted_at is null
  group by w.id, w.code, w.name, w.operating_system
  order by total_sessions desc, w.code;
$$;

-- ----------------------------------------------------------------------------
-- Staff activity report.
-- ----------------------------------------------------------------------------
create or replace function app.report_staff(
  p_from timestamptz default now() - interval '7 days',
  p_to   timestamptz default now()
)
returns table (
  user_id            uuid,
  full_name          text,
  role               text,
  cash_approvals     bigint,
  cash_amount        bigint,
  mpesa_monitoring   bigint,
  sessions_started   bigint,
  sessions_extended  bigint,
  commands_issued    bigint,
  last_activity_at   timestamptz
)
language sql
stable
security invoker
set search_path = public, app
as $$
  select
    m.user_id,
    pr.full_name,
    m.role,
    count(*) filter (where a.action = 'payment.approve_cash') as cash_approvals,
    coalesce(sum((a.metadata->>'amount')::numeric)
             filter (where a.action = 'payment.approve_cash'), 0)::bigint as cash_amount,
    count(*) filter (where a.action = 'mpesa.initiate_stk') as mpesa_monitoring,
    count(*) filter (where a.action = 'session.authorize') as sessions_started,
    count(*) filter (where a.action = 'session.extend') as sessions_extended,
    count(*) filter (where a.action like 'workstation.%' and a.outcome = 'success') as commands_issued,
    max(a.created_at) as last_activity_at
  from tenant_memberships m
  join profiles pr on pr.id = m.user_id
  left join audit_logs a
    on a.actor_user_id = m.user_id
   and a.tenant_id = m.tenant_id
   and a.created_at between p_from and p_to
  where m.tenant_id = app.current_tenant_id()
  group by m.user_id, pr.full_name, m.role
  order by last_activity_at desc nulls last;
$$;
