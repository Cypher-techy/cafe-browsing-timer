import Link from 'next/link';
import {
  MonitorSmartphone, ShieldCheck, Zap, Smartphone, Terminal, CreditCard,
  ArrowRight, CheckCircle2, BarChart3, Lock,
} from 'lucide-react';

const features = [
  {
    icon: <MonitorSmartphone className="h-5 w-5" />,
    title: 'Live workstation monitoring',
    text: 'Every computer in one view: online status, active sessions, remaining time, agent health and pending requests.',
  },
  {
    icon: <Lock className="h-5 w-5" />,
    title: 'Real remote control',
    text: 'Lock, unlock and terminate sessions through installed agents with signed commands and acknowledgement tracking.',
  },
  {
    icon: <CreditCard className="h-5 w-5" />,
    title: 'Verified payments',
    text: 'Cash approvals with server-side duration calculation and M-Pesa STK push that only activates on a verified callback.',
  },
  {
    icon: <ShieldCheck className="h-5 w-5" />,
    title: 'Strict business separation',
    text: 'Multi-tenant architecture with database-enforced isolation. Your data is never visible to another business.',
  },
  {
    icon: <Zap className="h-5 w-5" />,
    title: 'Accurate browsing timers',
    text: 'Signed session leases are enforced on the device with a monotonic clock - offline or clock changes never extend access.',
  },
  {
    icon: <Smartphone className="h-5 w-5" />,
    title: 'Manage from your phone',
    text: 'The dashboard is a progressive web app: approve cash, lock machines and watch revenue from Android or any device.',
  },
];

const steps = [
  'Register your business and configure pricing',
  'Install the agent on each computer with a one-time token',
  'Customers choose duration on the welcome screen',
  'Approve cash or verify M-Pesa - the workstation unlocks only then',
  'Sessions expire automatically and the machine locks itself',
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#080D1B]">
      {/* Nav */}
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2.5">
          <img src="/icon.svg" alt="" className="h-8 w-8" />
          <span className="text-lg font-semibold tracking-tight text-white">
            Cyber<span className="text-cyan-400">Deck</span>
          </span>
        </div>
        <nav className="flex items-center gap-3">
          <Link href="/login" className="btn-ghost text-sm">Sign in</Link>
          <Link href="/register" className="btn-primary text-sm">Register your cafe</Link>
        </nav>
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-6xl px-6 pb-16 pt-14 text-center">
        <div className="mx-auto mb-5 inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-1 text-xs font-medium text-cyan-300">
          <span className="dot dot-live" /> One universal platform - many independent businesses
        </div>
        <h1 className="mx-auto max-w-3xl text-4xl font-bold tracking-tight text-white sm:text-5xl">
          Run your entire cyber cafe from a{' '}
          <span className="text-cyan-400">single command centre</span>
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-base text-slate-400">
          CyberDeck manages workstations, enforces browsing time, verifies cash and M-Pesa
          payments, and keeps every business fully separated - built for cyber cafes,
          training centres and shared computer labs.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link href="/register" className="btn-primary px-6 py-3 text-base">
            Get started free <ArrowRight className="h-4 w-4" />
          </Link>
          <Link href="/login" className="btn-secondary px-6 py-3 text-base">
            Sign in to dashboard
          </Link>
        </div>

        {/* Command centre preview */}
        <div className="panel mx-auto mt-12 max-w-4xl overflow-hidden p-0 text-left">
          <div className="flex items-center gap-2 border-b border-slate-700/50 bg-slate-900/60 px-4 py-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/70" />
            <span className="ml-3 text-xs text-slate-500">dashboard.overview - live</span>
          </div>
          <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
            {[
              ['Available', '6', 'emerald'], ['Occupied', '4', 'cyan'],
              ['Locked', '2', 'slate'], ['Offline', '1', 'red'],
            ].map(([label, value, tone]) => (
              <div key={label} className="rounded-md border border-slate-700/40 bg-[#141D31] p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">{label}</div>
                <div className={`text-2xl font-semibold text-${tone}-300`}>{value}</div>
              </div>
            ))}
          </div>
          <div className="grid gap-2 px-4 pb-4 sm:grid-cols-3">
            {['PC-01', 'PC-02', 'PC-03'].map((code, i) => (
              <div key={code} className="flex items-center justify-between rounded-md border border-slate-700/40 bg-[#141D31] px-3 py-2.5 text-sm">
                <span className="font-medium text-slate-200">{code}</span>
                <span className="flex items-center gap-1.5 text-xs text-slate-400">
                  <span className={`dot ${i === 0 ? 'dot-live' : i === 1 ? 'dot-info' : 'dot-idle'}`} />
                  {i === 0 ? '01:24:10 left' : i === 1 ? 'active' : 'locked'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="mx-auto max-w-6xl px-6 pb-16">
        <h2 className="mb-8 text-center text-2xl font-semibold text-white">
          Everything operations need - nothing they don&apos;t
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div key={f.title} className="panel p-5">
              <div className="mb-3 inline-flex rounded-md border border-cyan-500/30 bg-cyan-500/10 p-2 text-cyan-300">
                {f.icon}
              </div>
              <h3 className="mb-1.5 font-medium text-white">{f.title}</h3>
              <p className="text-sm leading-relaxed text-slate-400">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="mx-auto max-w-4xl px-6 pb-16">
        <h2 className="mb-8 text-center text-2xl font-semibold text-white">How it works</h2>
        <ol className="space-y-3">
          {steps.map((s, i) => (
            <li key={s} className="panel flex items-start gap-3.5 px-4 py-3.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-cyan-500/15 text-xs font-bold text-cyan-300">
                {i + 1}
              </span>
              <span className="text-sm text-slate-300">{s}</span>
            </li>
          ))}
        </ol>
      </section>

      {/* Supported OS */}
      <section className="mx-auto max-w-4xl px-6 pb-16 text-center">
        <div className="panel p-8">
          <h2 className="mb-4 text-xl font-semibold text-white">Supported workstation agents</h2>
          <div className="flex flex-wrap items-center justify-center gap-6 text-sm text-slate-400">
            <span className="flex items-center gap-2"><Terminal className="h-4 w-4 text-cyan-400" /> Windows (C# service)</span>
            <span className="flex items-center gap-2"><Terminal className="h-4 w-4 text-violet-400" /> Linux (Python daemon)</span>
            <span className="flex items-center gap-2"><Smartphone className="h-4 w-4 text-emerald-400" /> Android management PWA</span>
            <span className="flex items-center gap-2"><BarChart3 className="h-4 w-4 text-blue-400" /> Real-time dashboards</span>
          </div>
          <p className="mt-4 text-xs text-slate-500">
            M-Pesa via Safaricom Daraja - configure your own credentials per business.
          </p>
        </div>
      </section>

      {/* CTA */}
      <section className="mx-auto max-w-4xl px-6 pb-20 text-center">
        <h2 className="text-2xl font-semibold text-white">Ready to take control?</h2>
        <p className="mt-2 text-slate-400">Register your business - it takes less than two minutes.</p>
        <Link href="/register" className="btn-primary mt-6 inline-flex px-6 py-3 text-base">
          Create your account <ArrowRight className="h-4 w-4" />
        </Link>
      </section>

      <footer className="border-t border-slate-800/70 py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-6 text-xs text-slate-600 sm:flex-row">
          <span>© {new Date().getFullYear()} CyberDeck - Universal cyber cafe operations platform</span>
          <span className="flex gap-4">
            <Link href="/login" className="hover:text-slate-400">Sign in</Link>
            <Link href="/register" className="hover:text-slate-400">Register</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
