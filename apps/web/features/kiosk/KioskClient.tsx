'use client';
/**
 * Customer self-service kiosk (unauthenticated).
 *
 * Flow: welcome → choose duration → pay (cash: request attendant /
 * M-Pesa: STK push) → live session view.
 *
 * All prices come from the server (/api/customer/*); the browser never
 * computes money. Payment success is only ever observed through the
 * verified callback (the kiosk just polls request status).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MonitorPlay, Clock, Wallet, Smartphone, CheckCircle2, ArrowLeft, Loader2,
  MessageSquare, RefreshCw,
} from 'lucide-react';
import { api, ApiError } from '@lib/client';
import { Button, money, fmtDuration, Field, Input } from '@components/ui';

interface Rate {
  id: string;
  label: string;
  minutes: number;
  amount: number;
}

interface KioskInfo {
  workstation: { code: string; name: string; status: string };
  business: { name: string; welcome_message: string; currency: string };
  payments: { cash: boolean; mpesa: boolean };
  selection: { self_service: boolean; extension_allowed: boolean };
  pricing: {
    billing_method: string;
    allow_custom_duration: boolean;
    packages: Array<{ id: string; name: string; duration_minutes: number; price: number }>;
  } | null;
}

type View = 'home' | 'duration' | 'pay_mpesa' | 'wait_mpesa' | 'pay_cash' | 'active';

const ERROR_MAP: Record<string, string> = {
  workstation_not_found: 'This workstation is not available right now.',
  workstation_not_available: 'This workstation is not available right now.',
  request_already_pending: 'There is already a request on this machine - please wait.',
  session_already_active: 'A session is already running on this machine.',
  self_selection_disabled: 'Please ask an attendant at the counter.',
  mpesa_not_enabled: 'M-Pesa is not available here - please pay cash at the counter.',
  cash_not_enabled: 'Cash payments are not accepted here.',
  mpesa_not_configured: 'M-Pesa is not set up yet - please pay cash at the counter.',
  mpesa_encryption_key_not_configured: 'M-Pesa is temporarily unavailable - please pay cash.',
  invalid_phone: 'Enter a valid Safaricom number, e.g. 0712345678.',
  request_not_found: 'Request not found - please start again.',
  already_processed: 'This request was already processed.',
  amount_too_small: 'That amount is below the minimum charge.',
  quote_failed: 'Pricing is unavailable - please see the attendant.',
  invalid_duration: 'That duration is not offered.',
  duration_not_allowed: 'That duration is not offered.',
};

export function KioskClient({ code, name }: { code: string; name: string }) {
  const [info, setInfo] = useState<KioskInfo | null>(null);
  const [view, setView] = useState<View>('home');
  const [selected, setSelected] = useState<Rate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [phone, setPhone] = useState('254');
  const [session, setSession] = useState<any>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<KioskInfo>(`/api/customer/${code}`);
      setInfo(res);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? (ERROR_MAP[err.message] ?? 'Cannot reach the server') : 'Cannot reach the server');
    }
  }, [code]);

  useEffect(() => { load(); }, [load]);

  // Poll request status: cash approval / verified M-Pesa callback flip this.
  useEffect(() => {
    if (!requestId || (view !== 'wait_mpesa' && view !== 'pay_cash')) return;
    const tick = async () => {
      try {
        const res: any = await api(`/api/customer/${code}/requests/${requestId}`);
        const status = res?.request?.status as string;
        if (status === 'approved' && res.session) {
          setSession(res.session);
          setView('active');
        } else if (['failed', 'cancelled', 'expired', 'rejected'].includes(status)) {
          setError(
            status === 'cancelled' ? 'Payment was cancelled on the phone.'
            : status === 'expired' ? 'The request expired - please start again.'
            : 'The payment could not be confirmed. Please try again or pay cash at the counter.',
          );
          setRequestId(null);
          setView('home');
        }
      } catch { /* keep waiting */ }
    };
    tick();
    pollRef.current = setInterval(tick, 4000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [view, requestId, code]);

  async function chooseRate(rate: Rate) {
    setSelected(rate);
    setError(null);
  }

  async function createRequest(method: 'cash' | 'mpesa') {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api<{ request_id: string; status: string }>(
        `/api/customer/${code}/requests`,
        {
          body: {
            duration_minutes: selected.minutes,
            payment_method: method,
            phone: method === 'mpesa' ? phone : undefined,
          },
        },
      );
      setRequestId(created.request_id);
      if (method === 'cash') {
        setView('pay_cash');
      } else {
        // Push the STK prompt. This is NOT payment - we wait for the callback.
        await api(`/api/customer/${code}/mpesa`, {
          body: { request_id: created.request_id, phone },
        });
        setView('wait_mpesa');
      }
    } catch (err) {
      const msg = err instanceof ApiError ? (ERROR_MAP[err.message] ?? err.message) : 'Something went wrong';
      setError(msg);
      if (msg.includes('attendant') || msg.includes('not available')) setView('home');
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setView('home'); setSelected(null); setRequestId(null);
    setSession(null); setError(null); setPhone('254');
  }

  const brand = info?.business;
  const rates: Rate[] = (info?.pricing?.packages ?? []).map((p) => ({
    id: p.id, label: p.name, minutes: p.duration_minutes, amount: p.price,
  }));
  const offline = info && ['offline', 'maintenance'].includes(info.workstation.status);

  // ---- Loading / error shell --------------------------------------------
  if (!info) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-slate-950 text-slate-400">
        {error ? (
          <>
            <p className="text-sm">{error}</p>
            <Button variant="secondary" onClick={load}>Retry</Button>
          </>
        ) : (
          <><Loader2 className="h-6 w-6 animate-spin text-cyan-500" /> Connecting…</>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-slate-950 text-white">
      {/* Brand header */}
      <header className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-lg bg-cyan-500/15">
            <MonitorPlay className="h-5 w-5 text-cyan-400" />
          </div>
          <div>
            <div className="text-base font-semibold">{brand?.name ?? 'Cyber café'}</div>
            <div className="text-xs text-slate-500">{name} · {info.workstation.code}</div>
          </div>
        </div>
        {view !== 'home' && view !== 'active' && (
          <button onClick={reset} className="btn-ghost text-sm">
            <ArrowLeft className="h-4 w-4" /> Start over
          </button>
        )}
      </header>

      <main className="flex flex-1 flex-col items-center justify-center px-6 py-8">
        <div className="w-full max-w-lg space-y-6">
          {error && (
            <div className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
              {error}
            </div>
          )}

          {offline && view === 'home' && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              This workstation is offline - please speak to an attendant.
            </div>
          )}

          {/* WELCOME */}
          {view === 'home' && (
            <div className="space-y-6 text-center">
              <div>
                <h1 className="text-3xl font-bold tracking-tight">
                  {brand?.welcome_message || 'Welcome'}
                </h1>
                <p className="mt-2 text-sm text-slate-400">
                  Choose how long you want to browse. Pay by M-Pesa or cash at the counter.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <button
                  className="flex flex-col items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 p-8 hover:bg-cyan-500/20 disabled:opacity-40"
                  onClick={() => setView('duration')}
                  disabled={!info.pricing || !!offline}
                >
                  <Clock className="h-8 w-8 text-cyan-400" />
                  <span className="font-semibold">Buy browsing time</span>
                  <span className="text-xs text-slate-400">Starts immediately after payment</span>
                </button>
                <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-700 p-8 text-slate-500">
                  <Wallet className="h-8 w-8" />
                  <span className="font-semibold">Ask for help</span>
                  <span className="text-xs">Speak to an attendant</span>
                </div>
              </div>
            </div>
          )}

          {/* DURATION */}
          {view === 'duration' && (
            <div className="space-y-5">
              <h2 className="text-center text-xl font-semibold">How long?</h2>
              {rates.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {rates.map((rate) => (
                    <button
                      key={rate.id}
                      onClick={() => chooseRate(rate)}
                      className={`rounded-xl border p-4 text-center transition ${
                        selected?.id === rate.id
                          ? 'border-cyan-500 bg-cyan-500/15'
                          : 'border-slate-700 hover:border-cyan-500/50'
                      }`}
                    >
                      <div className="text-lg font-bold">{rate.label}</div>
                      <div className="mt-1 text-sm text-cyan-300">
                        {money(rate.amount, brand?.currency)}
                      </div>
                      <div className="text-[11px] text-slate-500">{fmtDuration(rate.minutes)}</div>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-center text-sm text-slate-500">
                  Ask an attendant to start a session.
                </p>
              )}

              {info.pricing?.allow_custom_duration && (
                <CustomDuration
                  code={code}
                  currency={brand?.currency}
                  onDone={(minutes, amount) =>
                    setSelected({ id: `custom-${minutes}`, label: fmtDuration(minutes), minutes, amount })
                  }
                />
              )}

              {selected && (
                <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-sm text-slate-400">
                      {selected.label} on <strong className="text-white">{name}</strong>
                    </span>
                    <span className="text-lg font-bold text-cyan-300">
                      {money(selected.amount, brand?.currency)}
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {info.payments.mpesa && info.selection.self_service && (
                      <button
                        className="flex flex-col items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 hover:bg-emerald-500/20"
                        onClick={() => setView('pay_mpesa')}
                      >
                        <Smartphone className="h-5 w-5 text-emerald-400" />
                        <span className="text-sm font-semibold">Pay with M-Pesa</span>
                      </button>
                    )}
                    {info.payments.cash && (
                      <button
                        className="flex flex-col items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 hover:bg-amber-500/20"
                        onClick={() => createRequest('cash')}
                        disabled={busy}
                      >
                        <Wallet className="h-5 w-5 text-amber-400" />
                        <span className="text-sm font-semibold">Pay cash at counter</span>
                      </button>
                    )}
                  </div>
                  {!info.payments.mpesa && !info.payments.cash && (
                    <p className="text-center text-sm text-slate-500">
                      Please speak to an attendant to start.
                    </p>
                  )}
                  {info.payments.mpesa && !info.selection.self_service && (
                    <p className="mt-2 text-center text-xs text-slate-500">
                      M-Pesa self-service is disabled - ask an attendant.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* CASH */}
          {view === 'pay_cash' && (
            <div className="space-y-5 text-center">
              <MessageSquare className="mx-auto h-10 w-10 text-amber-400" />
              <h2 className="text-xl font-semibold">Pay at the counter</h2>
              <p className="text-sm text-slate-400">
                Take this request to the attendant and pay{' '}
                <strong className="text-white">{money(selected?.amount ?? 0, brand?.currency)}</strong>.
                Your time starts once the attendant confirms your cash payment.
              </p>
              <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-4 font-mono text-sm text-slate-300">
                Request #{requestId?.slice(0, 8)} · {selected?.label}
              </div>
              <p className="animate-pulse text-sm text-amber-300">Waiting for attendant confirmation…</p>
              <Button variant="ghost" onClick={load}><RefreshCw className="h-4 w-4" /> Refresh</Button>
            </div>
          )}

          {/* MPESA ENTRY */}
          {view === 'pay_mpesa' && (
            <div className="space-y-5">
              <h2 className="text-center text-xl font-semibold">M-Pesa payment</h2>
              <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-4 text-center">
                <div className="text-sm text-slate-400">{selected?.label}</div>
                <div className="text-2xl font-bold text-emerald-300">
                  {money(selected?.amount ?? 0, brand?.currency)}
                </div>
              </div>
              <Field label="Safaricom number" hint="You'll receive an STK prompt on this phone">
                <Input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/[^0-9+]/g, ''))}
                  placeholder="0712345678"
                  inputMode="numeric"
                  className="text-center text-lg"
                />
              </Field>
              <Button
                variant="primary"
                className="w-full !py-3.5 text-base"
                loading={busy}
                onClick={() => createRequest('mpesa')}
              >
                <Smartphone className="h-5 w-5" /> Send payment prompt
              </Button>
              <p className="text-center text-xs text-slate-500">
                Enter the M-Pesa PIN on your phone to authorize. Your session starts automatically
                once Safaricom confirms the payment.
              </p>
            </div>
          )}

          {/* WAITING FOR MPESA */}
          {view === 'wait_mpesa' && (
            <div className="space-y-5 text-center">
              <Loader2 className="mx-auto h-10 w-10 animate-spin text-emerald-400" />
              <h2 className="text-xl font-semibold">Check your phone</h2>
              <p className="text-sm text-slate-400">
                An M-Pesa prompt was sent to <strong className="text-white">{phone}</strong>.
                Enter your PIN to authorize{' '}
                <strong>{money(selected?.amount ?? 0, brand?.currency)}</strong>.
              </p>
              <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-3 font-mono text-xs text-slate-400">
                Request #{requestId?.slice(0, 8)} · waiting for confirmation…
              </div>
              <p className="text-xs text-slate-600">
                This screen updates automatically. Do not close it.
              </p>
              <Button variant="ghost" onClick={reset}>Cancel</Button>
            </div>
          )}

          {/* ACTIVE SESSION */}
          {view === 'active' && (
            <ActiveSession
              session={session}
              workstation={name}
              currency={brand?.currency}
              onDone={reset}
            />
          )}
        </div>
      </main>

      <footer className="border-t border-slate-800 px-6 py-3 text-center text-xs text-slate-600">
        {brand?.name}
      </footer>
    </div>
  );
}

/** Custom duration priced by a single server quote call - no client math. */
function CustomDuration({ code, currency, onDone }: {
  code: string; currency?: string; onDone: (m: number, a: number) => void;
}) {
  const [minutes, setMinutes] = useState('');
  const [quote, setQuote] = useState<{ amount: number; minutes: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function update(v: string) {
    setMinutes(v); setQuote(null); setError(null);
    if (timer.current) clearTimeout(timer.current);
    const n = Number(v);
    if (!v || Number.isNaN(n) || n < 1) return;
    timer.current = setTimeout(async () => {
      try {
        const res = await api<any>(`/api/customer/${code}/quote`, {
          body: { duration_minutes: n },
        });
        if (res.ok) setQuote({ amount: res.amount, minutes: res.duration_minutes });
        else setError(ERROR_MAP[res.error] ?? 'Quote unavailable');
      } catch (err) {
        setError(err instanceof ApiError ? (ERROR_MAP[err.message] ?? err.message) : 'Quote failed');
      }
    }, 400);
  }

  return (
    <div className="rounded-lg border border-slate-700 p-4">
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <Field label="Custom duration (minutes)">
            <input
              className="input"
              inputMode="numeric"
              value={minutes}
              onChange={(e) => update(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="e.g. 45"
            />
          </Field>
        </div>
        <div className="pb-1 text-right">
          {quote ? (
            <div className="text-lg font-bold text-cyan-300">{money(quote.amount, currency)}</div>
          ) : error ? (
            <div className="text-xs text-red-400">{error}</div>
          ) : (
            <div className="text-xs text-slate-600">quoted live</div>
          )}
        </div>
      </div>
      {quote && (
        <Button variant="primary" className="mt-3 w-full"
          onClick={() => onDone(quote.minutes, quote.amount)}>
          Choose {fmtDuration(quote.minutes)}
        </Button>
      )}
    </div>
  );
}

function ActiveSession({ session, workstation, currency, onDone }: {
  session: any; workstation: string; currency?: string; onDone: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const expiresAt = session?.expires_at ? new Date(session.expires_at).getTime() : 0;
  const startedAt = session?.started_at ? new Date(session.started_at).getTime() : expiresAt;
  const total = Math.max(1, (expiresAt - startedAt) / 1000);
  const remaining = Math.max(0, (expiresAt - now) / 1000);
  const pct = Math.max(0, Math.min(100, (remaining / total) * 100));
  const mm = Math.floor(remaining / 60);
  const ss = Math.floor(remaining % 60);

  return (
    <div className="space-y-6 text-center">
      <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-400" />
      <div>
        <h2 className="text-2xl font-bold text-emerald-300">You&apos;re online!</h2>
        <p className="mt-1 text-sm text-slate-400">{workstation} is ready to use.</p>
      </div>

      <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-6">
        <div className="text-sm text-slate-500">Time remaining</div>
        <div className="mt-1 font-mono text-5xl font-bold tracking-tight text-cyan-300">
          {mm}:{String(ss).padStart(2, '0')}
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full rounded-full transition-all ${pct < 20 ? 'bg-amber-500' : 'bg-cyan-500'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        {session?.approved_duration_minutes && (
          <div className="mt-3 text-xs text-slate-500">
            Paid session · {fmtDuration(session.approved_duration_minutes)}
          </div>
        )}
      </div>

      <p className="text-xs text-slate-600">
        The timer is enforced by the server. Need more time? Ask an attendant before it runs out.
      </p>
      <Button variant="ghost" onClick={onDone}>Done</Button>
    </div>
  );
}
