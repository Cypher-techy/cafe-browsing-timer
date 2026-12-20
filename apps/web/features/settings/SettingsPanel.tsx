'use client';
/**
 * Business profile + operational settings + branding (logo upload).
 * Identity flows through every surface: dashboards, kiosk, receipts, reports.
 */
import React, { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Save, Upload, Building2, SlidersHorizontal } from 'lucide-react';
import { api, apiForm, ApiError } from '@lib/client';
import { Badge, Button, Input, Select, Field, Toast, Textarea, Toggle } from '@components/ui';

interface Profile {
  business_name: string;
  description: string;
  physical_location: string;
  phone: string;
  email: string;
  website: string;
  currency: string;
  receipt_footer: string;
  welcome_message: string;
  tax_enabled: boolean;
  tax_rate: number;
  tax_number: string;
  registration_number: string;
  has_logo: boolean;
}

interface Settings {
  timezone: string;
  heartbeat_interval_seconds: number;
  offline_threshold_seconds: number;
  allow_customer_self_selection: boolean;
  allow_cash_payments: boolean;
  allow_mpesa_payments: boolean;
  session_extension_allowed: boolean;
  complimentary_extensions_allowed: boolean;
  request_expiry_minutes: number;
  emergency_lock_requires_confirm: boolean;
  receipt_format: string;
  workstation_grid_view: string;
}

export function SettingsPanel({ profile, settings }: { profile: Profile; settings: Settings }) {
  const router = useRouter();
  const [p, setP] = useState(profile);
  const [s, setS] = useState(settings);
  const [busy, setBusy] = useState<'profile' | 'settings' | 'logo' | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy('profile');
    try {
      await api('/api/tenant/profile', { body: p });
      setToast({ msg: 'Business profile saved - branding updated everywhere', tone: 'success' });
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Save failed', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy('settings');
    try {
      await api('/api/tenant/settings', { body: s });
      setToast({ msg: 'Settings saved', tone: 'success' });
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Save failed', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function uploadLogo(file: File) {
    setBusy('logo');
    try {
      const fd = new FormData();
      fd.append('logo', file);
      await apiForm('/api/tenant/logo', fd);
      setToast({ msg: 'Logo updated', tone: 'success' });
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Upload failed', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-white">Business settings</h1>
        <p className="text-xs text-slate-500">Your identity - shown on dashboards, kiosk screens and receipts</p>
      </div>

      {/* Profile */}
      <form onSubmit={saveProfile} className="panel space-y-4 p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
          <Building2 className="h-4 w-4 text-cyan-400" /> Business profile
        </h2>

        <div className="flex items-center gap-4">
          <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
            {p.has_logo ? (
              <img src={`/api/tenant/logo?v=${Date.now()}`} alt="" className="h-full w-full object-cover"
                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
            ) : (
              <Building2 className="h-6 w-6 text-slate-600" />
            )}
          </div>
          <div>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])}
            />
            <Button type="button" variant="secondary" loading={busy === 'logo'}
              onClick={() => fileRef.current?.click()}>
              <Upload className="h-4 w-4" /> {p.has_logo ? 'Replace logo' : 'Upload logo'}
            </Button>
            <p className="mt-1 text-xs text-slate-600">PNG/JPG/WEBP/SVG, max 2 MB</p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name">
            <Input required value={p.business_name} onChange={(e) => setP({ ...p, business_name: e.target.value })} />
          </Field>
          <Field label="Currency">
            <Input required maxLength={3} value={p.currency}
              onChange={(e) => setP({ ...p, currency: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Phone">
            <Input value={p.phone ?? ''} onChange={(e) => setP({ ...p, phone: e.target.value })} />
          </Field>
          <Field label="Email">
            <Input type="email" value={p.email ?? ''} onChange={(e) => setP({ ...p, email: e.target.value })} />
          </Field>
          <Field label="Location">
            <Input value={p.physical_location ?? ''} onChange={(e) => setP({ ...p, physical_location: e.target.value })} />
          </Field>
          <Field label="Website">
            <Input value={p.website ?? ''} onChange={(e) => setP({ ...p, website: e.target.value })} />
          </Field>
        </div>
        <Field label="Description">
          <Textarea rows={2} value={p.description ?? ''} onChange={(e) => setP({ ...p, description: e.target.value })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Welcome message" hint="Shown on the customer workstation screen">
            <Input value={p.welcome_message ?? ''} onChange={(e) => setP({ ...p, welcome_message: e.target.value })} />
          </Field>
          <Field label="Receipt footer">
            <Input value={p.receipt_footer ?? ''} onChange={(e) => setP({ ...p, receipt_footer: e.target.value })} />
          </Field>
        </div>

        <div className="grid gap-4 border-t border-slate-800 pt-4 sm:grid-cols-3">
          <Toggle label="Charge tax" checked={p.tax_enabled}
            onChange={(v) => setP({ ...p, tax_enabled: v })} />
          <Field label="Tax rate (%)">
            <Input type="number" min={0} max={100} step={0.1} disabled={!p.tax_enabled}
              value={p.tax_rate} onChange={(e) => setP({ ...p, tax_rate: Number(e.target.value) })} />
          </Field>
          <Field label="Tax number">
            <Input disabled={!p.tax_enabled} value={p.tax_number ?? ''}
              onChange={(e) => setP({ ...p, tax_number: e.target.value })} />
          </Field>
        </div>

        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={busy === 'profile'}>
            <Save className="h-4 w-4" /> Save profile
          </Button>
        </div>
      </form>

      {/* Operational settings */}
      <form onSubmit={saveSettings} className="panel space-y-4 p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
          <SlidersHorizontal className="h-4 w-4 text-violet-400" /> Operational settings
        </h2>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Timezone">
            <Input value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} />
          </Field>
          <Field label="Heartbeat interval (s)" hint="Agent check-in frequency (10-120)">
            <Input type="number" min={10} max={120} value={s.heartbeat_interval_seconds}
              onChange={(e) => setS({ ...s, heartbeat_interval_seconds: Number(e.target.value) })} />
          </Field>
          <Field label="Offline threshold (s)" hint="Silence before marked offline">
            <Input type="number" min={30} max={600} value={s.offline_threshold_seconds}
              onChange={(e) => setS({ ...s, offline_threshold_seconds: Number(e.target.value) })} />
          </Field>
          <Field label="Request expiry (min)">
            <Input type="number" min={1} max={240} value={s.request_expiry_minutes}
              onChange={(e) => setS({ ...s, request_expiry_minutes: Number(e.target.value) })} />
          </Field>
          <Field label="Receipt format">
            <Select value={s.receipt_format} onChange={(e) => setS({ ...s, receipt_format: e.target.value })}>
              <option value="A5">A5</option>
              <option value="A4">A4</option>
              <option value="thermal80">Thermal 80mm</option>
            </Select>
          </Field>
          <Field label="Default grid view">
            <Select value={s.workstation_grid_view} onChange={(e) => setS({ ...s, workstation_grid_view: e.target.value })}>
              <option value="grid">Grid cards</option>
              <option value="table">Table</option>
            </Select>
          </Field>
        </div>

        <div className="space-y-2.5 border-t border-slate-800 pt-4">
          <Toggle label="Allow customer self-service duration selection"
            checked={s.allow_customer_self_selection}
            onChange={(v) => setS({ ...s, allow_customer_self_selection: v })} />
          <Toggle label="Accept cash payments" checked={s.allow_cash_payments}
            onChange={(v) => setS({ ...s, allow_cash_payments: v })} />
          <Toggle label="Accept M-Pesa payments (requires configuration)"
            checked={s.allow_mpesa_payments}
            onChange={(v) => setS({ ...s, allow_mpesa_payments: v })} />
          <Toggle label="Allow session extensions" checked={s.session_extension_allowed}
            onChange={(v) => setS({ ...s, session_extension_allowed: v })} />
          <Toggle label="Allow attendants to grant complimentary extensions"
            checked={s.complimentary_extensions_allowed}
            onChange={(v) => setS({ ...s, complimentary_extensions_allowed: v })} />
          <Toggle label="Require confirmation for emergency lock-all"
            checked={s.emergency_lock_requires_confirm}
            onChange={(v) => setS({ ...s, emergency_lock_requires_confirm: v })} />
        </div>

        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={busy === 'settings'}>
            <Save className="h-4 w-4" /> Save settings
          </Button>
        </div>
      </form>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}
