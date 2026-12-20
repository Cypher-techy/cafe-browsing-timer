'use client';
/**
 * M-Pesa (Safaricom Daraja) configuration. Secrets are encrypted server-side
 * with PAYMENT_ENCRYPTION_KEY and are NEVER sent back to this screen - only
 * masked status flags.
 */
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Save, ShieldCheck, ExternalLink, Info } from 'lucide-react';
import { api, ApiError } from '@lib/client';
import { Badge, Button, Field, Input, Select, Toast, SecretField, Toggle } from '@components/ui';

interface MpesaConfig {
  environment: string;
  account_reference: string | null;
  callback_url: string | null;
  is_active: boolean;
  configured: boolean;
  configured_at: string | null;
}

export function PaymentsConfigPanel({
  config, allowMpesa,
}: {
  config: MpesaConfig | null;
  allowMpesa: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    environment: config?.environment ?? 'sandbox',
    consumer_key: '',
    consumer_secret: '',
    shortcode: '',
    passkey: '',
    callback_url: config?.callback_url ?? `${typeof location !== 'undefined' ? location.origin : ''}/api/payments/mpesa/callback`,
    account_reference: config?.account_reference ?? '',
    is_active: config?.is_active ?? false,
  });
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/tenant/payment-config', { body: form });
      setToast({ msg: 'M-Pesa configuration saved (secrets encrypted at rest)', tone: 'success' });
      setForm((f) => ({ ...f, consumer_key: '', consumer_secret: '', passkey: '' }));
      router.refresh();
    } catch (err) {
      setToast({
        msg: err instanceof ApiError
          ? (err.message === 'server_encryption_key_not_configured'
              ? 'Server missing PAYMENT_ENCRYPTION_KEY - set it in .env first.'
              : err.message)
          : 'Save failed',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-white">M-Pesa payment settings</h1>
        <p className="text-xs text-slate-500">
          Safaricom Daraja Buy Goods (STK Push) - per-business credentials
        </p>
      </div>

      {/* Status */}
      <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <ShieldCheck className={`h-5 w-5 ${config?.configured ? 'text-emerald-400' : 'text-slate-600'}`} />
          <div>
            <div className="text-sm font-medium text-slate-200">
              {config?.configured ? 'Credentials stored' : 'Not configured'}
              {config?.is_active && <Badge tone="green" className="ml-2">ACTIVE</Badge>}
            </div>
            <div className="text-xs text-slate-500">
              {config?.configured_at
                ? `Configured ${new Date(config.configured_at).toLocaleString()} · secrets never displayed`
                : 'Enter your Daraja credentials below to enable M-Pesa payments'}
            </div>
          </div>
        </div>
        <Badge tone={config?.environment === 'production' ? 'red' : 'amber'}>
          {config?.environment ?? 'sandbox'}
        </Badge>
      </div>

      {!allowMpesa && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          M-Pesa is disabled in Business settings → enable &quot;Accept M-Pesa payments&quot; to use it on the kiosk.
        </div>
      )}

      <form onSubmit={save} className="panel space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Daraja environment">
            <Select value={form.environment}
              onChange={(e) => setForm({ ...form, environment: e.target.value as any })}>
              <option value="sandbox">Sandbox (testing)</option>
              <option value="production">Production (live)</option>
            </Select>
          </Field>
          <Field label="Account reference" hint="Shows on the customer's STK prompt (max 12 chars)">
            <Input required maxLength={12} value={form.account_reference}
              onChange={(e) => setForm({ ...form, account_reference: e.target.value })}
                placeholder="MYCAFE" />
          </Field>
          <Field label="Consumer key" hint={config?.configured ? 'Stored - leave blank to keep current' : undefined}>
            <SecretField value={form.consumer_key} onChange={(v) => setForm({ ...form, consumer_key: v })}
              placeholder={config?.configured ? '•••••••• (stored)' : 'From Daraja portal'} />
          </Field>
          <Field label="Consumer secret" hint={config?.configured ? 'Stored - leave blank to keep current' : undefined}>
            <SecretField value={form.consumer_secret} onChange={(v) => setForm({ ...form, consumer_secret: v })}
              placeholder={config?.configured ? '•••••••• (stored)' : 'From Daraja portal'} />
          </Field>
          <Field label="Business short code / Till">
            <SecretField value={form.shortcode} onChange={(v) => setForm({ ...form, shortcode: v })}
              placeholder={config?.configured ? '•••• (stored)' : 'e.g. 174379'} />
          </Field>
          <Field label="STK passkey" hint={config?.configured ? 'Stored - leave blank to keep current' : undefined}>
            <SecretField value={form.passkey} onChange={(v) => setForm({ ...form, passkey: v })}
              placeholder={config?.configured ? '•••••••• (stored)' : 'From Daraja portal'} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Callback URL" hint="Safaricom must reach this URL - use HTTPS in production">
              <Input required type="url" value={form.callback_url}
                onChange={(e) => setForm({ ...form, callback_url: e.target.value })} />
            </Field>
          </div>
        </div>

        <div className="border-t border-slate-800 pt-4">
          <Toggle label="Enable M-Pesa collection with these credentials"
            checked={form.is_active}
            onChange={(v) => setForm({ ...form, is_active: v })} />
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 pt-4">
          <a
            href="https://developer.safaricom.co.ke/"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 text-xs text-cyan-400 hover:underline"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Get credentials on the Daraja portal
          </a>
          <Button type="submit" variant="primary" loading={busy}>
            <Save className="h-4 w-4" /> Save configuration
          </Button>
        </div>
      </form>

      <div className="panel flex gap-3 p-4 text-xs text-slate-500">
        <Info className="h-4 w-4 shrink-0 text-cyan-500" />
        <div className="space-y-1">
          <p>
            <strong className="text-slate-400">How payments activate:</strong> the customer enters their
            phone, Safaricom sends an STK prompt, and only a verified success callback authorizes the
            session. An initiated push is never treated as payment.
          </p>
          <p>
            Credentials are AES-256-GCM encrypted with the server&apos;s PAYMENT_ENCRYPTION_KEY and are
            never returned by any API, embedded in apps, or logged.
          </p>
          <p>
            Sandbox testing requires Daraja sandbox credentials; production requires a Paybill/Till
            approved for Buy Goods. See docs/payments.md.
          </p>
        </div>
      </div>

      {toast && <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}
