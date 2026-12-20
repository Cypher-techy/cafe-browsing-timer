'use client';
/**
 * Pricing configuration. All values are validated server-side; the customer
 * kiosk always receives quotes computed by the backend pricing engine.
 */
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Save, Plus, Trash2, Package } from 'lucide-react';
import { api, ApiError } from '@lib/client';
import { Badge, Button, Input, Select, Field, Toast, Table, money, fmtDuration } from '@components/ui';

interface Rule {
  id: string;
  billing_method: 'hourly' | 'per_minute' | 'session';
  hourly_rate: string | number;
  per_minute_rate: string | number;
  session_rate: string | number;
  minimum_minutes: number;
  maximum_minutes: number;
  increment_minutes: number;
  rounding_policy: 'up' | 'down' | 'nearest';
  minimum_charge: string | number;
  allow_custom_duration: boolean;
  allow_customer_self_selection: boolean;
  plan_name: string;
}

interface Pkg {
  id: string;
  name: string;
  duration_minutes: number;
  price: string | number;
  active: boolean;
}

export function PricingPanel({ rule, packages }: { rule: Rule; packages: Pkg[] }) {
  const router = useRouter();
  const [form, setForm] = useState({
    billing_method: rule?.billing_method ?? 'hourly',
    hourly_rate: Number(rule?.hourly_rate ?? 50),
    per_minute_rate: Number(rule?.per_minute_rate ?? 0),
    session_rate: Number(rule?.session_rate ?? 0),
    minimum_minutes: Number(rule?.minimum_minutes ?? 10),
    maximum_minutes: Number(rule?.maximum_minutes ?? 480),
    increment_minutes: Number(rule?.increment_minutes ?? 5),
    rounding_policy: rule?.rounding_policy ?? 'up',
    minimum_charge: Number(rule?.minimum_charge ?? 5),
    allow_custom_duration: rule?.allow_custom_duration !== false,
    allow_customer_self_selection: rule?.allow_customer_self_selection !== false,
  });
  const [pkg, setPkg] = useState({ name: '', duration_minutes: 60, price: 50 });
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/pricing', { body: form });
      setToast({ msg: 'Pricing updated - new quotes use these rules immediately', tone: 'success' });
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Save failed', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function addPkg(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/api/pricing/packages', { body: pkg });
      setPkg({ name: '', duration_minutes: 60, price: 50 });
      setToast({ msg: 'Package added', tone: 'success' });
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Failed', tone: 'error' });
    }
  }

  async function removePkg(id: string) {
    if (!confirm('Delete this package?')) return;
    try {
      await api(`/api/pricing/packages/${id}`, { method: 'DELETE' });
      router.refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Failed', tone: 'error' });
    }
  }

  // Live preview using the same engine semantics (server quotes remain authoritative).
  const preview =
    form.billing_method === 'hourly'
      ? Math.max(form.minimum_charge, Math.ceil((form.hourly_rate * 60) / 60))
      : form.billing_method === 'per_minute'
        ? Math.max(form.minimum_charge, Math.ceil(form.per_minute_rate * 60))
        : form.session_rate;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-white">Pricing</h1>
        <p className="text-xs text-slate-500">
          Plan: {rule?.plan_name ?? '—'} · every quote and cash approval is computed server-side
        </p>
      </div>

      <form onSubmit={save} className="panel space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Billing method">
            <Select value={form.billing_method} onChange={(e) => set('billing_method', e.target.value)}>
              <option value="hourly">Hourly rate</option>
              <option value="per_minute">Per minute</option>
              <option value="session">Flat session rate</option>
            </Select>
          </Field>
          <Field label="Hourly rate (KES)">
            <Input type="number" min={0} step="0.5" disabled={form.billing_method !== 'hourly'}
              value={form.hourly_rate} onChange={(e) => set('hourly_rate', Number(e.target.value))} />
          </Field>
          <Field label="Per-minute rate (KES)">
            <Input type="number" min={0} step="0.01" disabled={form.billing_method !== 'per_minute'}
              value={form.per_minute_rate} onChange={(e) => set('per_minute_rate', Number(e.target.value))} />
          </Field>
          <Field label="Flat session rate (KES)">
            <Input type="number" min={0} step="1" disabled={form.billing_method !== 'session'}
              value={form.session_rate} onChange={(e) => set('session_rate', Number(e.target.value))} />
          </Field>
          <Field label="Minimum duration (min)">
            <Input type="number" min={1} value={form.minimum_minutes}
              onChange={(e) => set('minimum_minutes', Number(e.target.value))} />
          </Field>
          <Field label="Maximum duration (min)">
            <Input type="number" min={2} value={form.maximum_minutes}
              onChange={(e) => set('maximum_minutes', Number(e.target.value))} />
          </Field>
          <Field label="Duration increment (min)" hint="Customer selections snap to this grid">
            <Input type="number" min={1} value={form.increment_minutes}
              onChange={(e) => set('increment_minutes', Number(e.target.value))} />
          </Field>
          <Field label="Rounding policy">
            <Select value={form.rounding_policy} onChange={(e) => set('rounding_policy', e.target.value)}>
              <option value="up">Round up</option>
              <option value="down">Round down</option>
              <option value="nearest">Nearest</option>
            </Select>
          </Field>
          <Field label="Minimum charge (KES)">
            <Input type="number" min={0} value={form.minimum_charge}
              onChange={(e) => set('minimum_charge', Number(e.target.value))} />
          </Field>
        </div>

        <div className="space-y-2 border-t border-slate-800 pt-3">
          <ToggleRow label="Allow customers to choose custom durations"
            checked={form.allow_custom_duration} onChange={(v) => set('allow_custom_duration', v)} />
          <ToggleRow label="Customer self-selection enabled (kiosk ordering)"
            checked={form.allow_customer_self_selection} onChange={(v) => set('allow_customer_self_selection', v)} />
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 pt-4">
          <div className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
            Example: 1 hour costs <strong>{money(preview)}</strong> under current settings
          </div>
          <Button type="submit" variant="primary" loading={busy}>
            <Save className="h-4 w-4" /> Save pricing
          </Button>
        </div>
      </form>

      {/* Packages */}
      <div className="panel">
        <div className="flex items-center justify-between border-b border-slate-700/50 px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Package className="h-4 w-4 text-violet-400" /> Fixed packages
          </h2>
          <Badge tone="violet">{packages.length}</Badge>
        </div>
        <div className="p-4">
          <form onSubmit={addPkg} className="mb-4 flex flex-wrap items-end gap-3">
            <div className="min-w-40 flex-1">
              <Field label="Name"><Input required value={pkg.name}
                onChange={(e) => setPkg({ ...pkg, name: e.target.value })} placeholder="2 hours special" /></Field>
            </div>
            <div className="w-28">
              <Field label="Minutes"><Input type="number" min={1} value={pkg.duration_minutes}
                onChange={(e) => setPkg({ ...pkg, duration_minutes: Number(e.target.value) })} /></Field>
            </div>
            <div className="w-28">
              <Field label="Price (KES)"><Input type="number" min={0} value={pkg.price}
                onChange={(e) => setPkg({ ...pkg, price: Number(e.target.value) })} /></Field>
            </div>
            <Button type="submit" variant="primary"><Plus className="h-4 w-4" /> Add</Button>
          </form>

          {packages.length === 0 ? (
            <p className="text-sm text-slate-600">No packages yet - customers will only see custom durations.</p>
          ) : (
            <Table>
              <thead className="bg-slate-900/60">
                <tr>
                  <th className="th">Package</th>
                  <th className="th">Duration</th>
                  <th className="th">Price</th>
                  <th className="th">Effective rate</th>
                  <th className="th text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {packages.map((p) => (
                  <tr key={p.id}>
                    <td className="td font-medium text-white">{p.name}</td>
                    <td className="td">{fmtDuration(p.duration_minutes)}</td>
                    <td className="td">{money(p.price)}</td>
                    <td className="td text-slate-400">
                      {money(Number(p.price) / (p.duration_minutes / 60))}/hour
                    </td>
                    <td className="td text-right">
                      <Button variant="ghost" className="!px-2 !py-1" onClick={() => removePkg(p.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      </div>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 text-sm text-slate-300">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
