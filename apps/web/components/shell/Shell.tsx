'use client';
/**
 * Dashboard shell: sidebar navigation, topbar (branding, notifications,
 * account) and the live SSE connection that refreshes server components
 * when backend state changes.
 */
import React, { useEffect, useRef, useState, useCallback } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard, Monitor, Inbox, Timer, Wallet, DollarSign, Users,
  BarChart3, Bell, Settings, ShieldCheck, LogOut, Menu, X, CreditCard,
  Building2, Activity,
} from 'lucide-react';
import { api } from '@lib/client';

interface ShellProps {
  user: { id: string; full_name: string; platform_role: string | null };
  tenant: { id: string; role: 'owner' | 'attendant'; permissions: Record<string, boolean> };
  children: React.ReactNode;
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
  show: boolean;
}

export function Shell({ user, tenant, children }: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [profile, setProfile] = useState<{ business_name?: string; logo_mime?: string | null } | null>(null);
  const lastRefresh = useRef(0);

  const isOwner = tenant.role === 'owner';
  const p = tenant.permissions ?? {};

  const nav: NavItem[] = [
    { href: '/dashboard', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" />, show: true },
    { href: '/dashboard/workstations', label: 'Workstations', icon: <Monitor className="h-4 w-4" />, show: p.view_workstations !== false },
    { href: '/dashboard/requests', label: 'Customer requests', icon: <Inbox className="h-4 w-4" />, show: p.register_requests !== false },
    { href: '/dashboard/sessions', label: 'Sessions', icon: <Timer className="h-4 w-4" />, show: p.view_workstations !== false },
    { href: '/dashboard/payments', label: 'Transactions', icon: <Wallet className="h-4 w-4" />, show: p.view_transactions !== false },
    { href: '/dashboard/pricing', label: 'Pricing', icon: <DollarSign className="h-4 w-4" />, show: isOwner },
    { href: '/dashboard/staff', label: 'Staff', icon: <Users className="h-4 w-4" />, show: isOwner },
    { href: '/dashboard/reports', label: 'Reports', icon: <BarChart3 className="h-4 w-4" />, show: isOwner || p.view_reports === true },
    { href: '/dashboard/notifications', label: 'Notifications', icon: <Bell className="h-4 w-4" />, show: true },
    { href: '/dashboard/settings', label: 'Business settings', icon: <Settings className="h-4 w-4" />, show: isOwner },
    { href: '/dashboard/settings/payments', label: 'M-Pesa config', icon: <CreditCard className="h-4 w-4" />, show: isOwner },
    { href: '/dashboard/audit', label: 'Audit logs', icon: <ShieldCheck className="h-4 w-4" />, show: isOwner },
  ];

  const loadBadge = useCallback(async () => {
    try {
      const res = await api<{ unread: number }>('/api/notifications?unread=1&limit=1');
      setUnread(res.unread ?? 0);
    } catch { /* unauthenticated edge */ }
  }, []);

  const loadProfile = useCallback(async () => {
    try {
      const res = await api<{ business_name: string; logo_mime: string | null }>('/api/tenant/profile');
      setProfile(res);
    } catch { /* attendants may still read profile via policy */ }
  }, []);

  useEffect(() => {
    loadBadge();
    loadProfile();
    const t = setInterval(loadBadge, 30_000);
    return () => clearInterval(t);
  }, [loadBadge, loadProfile]);

  // Live updates: SSE -> throttled router.refresh()
  useEffect(() => {
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/events/stream');
      const onEvent = () => {
        const now = Date.now();
        if (now - lastRefresh.current > 2500) {
          lastRefresh.current = now;
          router.refresh();
          loadBadge();
        }
      };
      ['workstation_updated', 'command_updated', 'request_updated', 'session_updated',
       'payment_updated', 'notification', 'dashboard'].forEach((t) =>
        es!.addEventListener(t, onEvent),
      );
    } catch { /* SSE unavailable: manual refresh still works */ }
    return () => es?.close();
  }, [router, loadBadge]);

  async function logout() {
    try { await api('/api/auth/logout', { body: {} }); } catch { /* ignore */ }
    router.push('/login');
    router.refresh();
  }

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 border-b border-slate-800 px-5 py-4">
        <img src="/icon.svg" alt="" className="h-7 w-7" />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-white">
            {profile?.business_name ?? 'CyberDeck'}
          </div>
          <div className="text-[10px] uppercase tracking-widest text-slate-500">
            {tenant.role === 'owner' ? 'Owner console' : 'Attendant console'}
          </div>
        </div>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-3">
        {nav.filter((n) => n.show).map((n) => {
          const active = n.href === '/dashboard'
            ? pathname === '/dashboard'
            : pathname.startsWith(n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors ${
                active
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              {n.icon}
              <span>{n.label}</span>
              {n.href === '/dashboard/notifications' && unread > 0 && (
                <span className="ml-auto rounded-full bg-cyan-500 px-1.5 py-0.5 text-[10px] font-bold text-midnight">
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </Link>
          );
        })}
        {user.platform_role === 'platform_super_admin' && (
          <Link
            href="/admin"
            className="mt-2 flex items-center gap-2.5 rounded-md border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-sm text-violet-300"
          >
            <ShieldCheck className="h-4 w-4" /> Platform admin
          </Link>
        )}
      </nav>
      <div className="border-t border-slate-800 px-4 py-3">
        <div className="mb-2 truncate text-xs text-slate-500">{user.full_name}</div>
        <button onClick={logout} className="flex w-full items-center gap-2 text-xs text-slate-400 hover:text-red-400">
          <LogOut className="h-3.5 w-3.5" /> Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#080D1B]">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-slate-800 bg-[#0B1220] lg:block">
        {sidebar}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 border-r border-slate-800 bg-[#0B1220]">
            {sidebar}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        {/* Topbar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-800 bg-[#080D1B]/95 px-4 backdrop-blur">
          <div className="flex items-center gap-3">
            <button className="btn-ghost !px-2 lg:hidden" onClick={() => setMobileOpen(!mobileOpen)}>
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <div className="hidden items-center gap-2 text-xs text-slate-500 sm:flex">
              <Activity className="h-3.5 w-3.5 text-cyan-500" />
              <span className="dot dot-live" /> Live
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/dashboard/notifications" className="relative btn-ghost !px-2.5">
              <Bell className="h-4.5 w-4.5" />
              {unread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-500 px-1 text-[9px] font-bold text-midnight">
                  {unread}
                </span>
              )}
            </Link>
            <span className="hidden rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-400 sm:inline">
              {profile?.business_name ?? '...'}
            </span>
            <Link href="/dashboard/settings" className="btn-ghost !px-2.5" title="Business settings">
              <Building2 className="h-4 w-4" />
            </Link>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
