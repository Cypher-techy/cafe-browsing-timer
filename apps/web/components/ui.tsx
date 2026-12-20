'use client';
/**
 * Shared UI primitives - shadcn-style, hand-built on Tailwind.
 * Consistent iconography (Lucide), compact sizing, no decorative fluff.
 */
import React from 'react';
import {
  CheckCircle2, XCircle, AlertTriangle, Clock, Loader2, Copy, Eye, EyeOff,
} from 'lucide-react';

export function Badge({
  children,
  tone = 'default',
  className = '',
}: {
  children: React.ReactNode;
  tone?: 'default' | 'cyan' | 'green' | 'amber' | 'red' | 'violet' | 'grey';
  className?: string;
}) {
  const tones: Record<string, string> = {
    default: 'bg-slate-700/60 text-slate-300',
    cyan: 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30',
    green: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
    amber: 'bg-amber-500/15 text-amber-300 border border-amber-500/30',
    red: 'bg-red-500/15 text-red-300 border border-red-500/30',
    violet: 'bg-violet-500/15 text-violet-300 border border-violet-500/30',
    grey: 'bg-slate-600/30 text-slate-400 border border-slate-600/40',
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function StatusDot({ status }: { status: string }) {
  const cls =
    status === 'available' || status === 'online' || status === 'active' ? 'dot-live'
    : status === 'occupied' ? 'dot-info'
    : status === 'locked' ? 'dot-idle'
    : status === 'offline' ? 'dot-critical'
    : status === 'maintenance' ? 'dot-warning'
    : 'dot-idle';
  return <span className={`dot ${cls}`} />;
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`panel ${className}`}>{children}</div>;
}

export function StatCard({
  label,
  value,
  sub,
  accent = 'cyan',
  icon,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  accent?: 'cyan' | 'green' | 'amber' | 'red' | 'violet' | 'blue' | 'grey';
  icon?: React.ReactNode;
}) {
  const accents: Record<string, string> = {
    cyan: 'text-cyan-300', green: 'text-emerald-300', amber: 'text-amber-300',
    red: 'text-red-300', violet: 'text-violet-300', blue: 'text-blue-300',
    grey: 'text-slate-300',
  };
  return (
    <div className="card-stat">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-400">{label}</span>
        {icon && <span className={accents[accent]}>{icon}</span>}
      </div>
      <div className={`text-2xl font-semibold tabular-nums ${accents[accent]}`}>{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export function Button({
  children,
  variant = 'secondary',
  loading = false,
  disabled,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'ghost';
  loading?: boolean;
}) {
  const cls = {
    primary: 'btn-primary', secondary: 'btn-secondary',
    danger: 'btn-danger', success: 'btn-success', ghost: 'btn-ghost',
  }[variant];
  return (
    <button
      className={`${cls} ${className}`}
      disabled={disabled || loading}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`input ${props.className ?? ''}`} {...props} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`input ${props.className ?? ''}`} {...props} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`input ${props.className ?? ''}`} {...props} />;
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <label className={`flex items-center gap-3 text-sm ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 rounded-full transition-colors ${checked ? 'bg-cyan-500' : 'bg-slate-600'}`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-4.5 left-0.5' : 'left-0.5'}`}
          style={{ transform: checked ? 'translateX(16px)' : 'translateX(0)' }}
        />
      </button>
      {label && <span className="text-slate-300">{label}</span>}
    </label>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  width?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70" onClick={onClose} />
      <div className={`panel relative w-full ${width} shadow-2xl`}>
        <div className="flex items-center justify-between border-b border-slate-700/60 px-5 py-3.5">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">{title}</h3>
          <button onClick={onClose} className="btn-ghost !px-2" aria-label="Close">
            <XCircle className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70" onClick={onCancel} />
      <div className="panel relative w-full max-w-md shadow-2xl">
        <div className="px-5 py-4">
          <div className="mb-2 flex items-center gap-2">
            {danger ? (
              <AlertTriangle className="h-5 w-5 text-amber-400" />
            ) : (
              <CheckCircle2 className="h-5 w-5 text-cyan-400" />
            )}
            <h3 className="font-semibold text-slate-100">{title}</h3>
          </div>
          <div className="text-sm text-slate-400">{message}</div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={onCancel}>Cancel</Button>
            <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, subtitle }: { icon?: React.ReactNode; title: string; subtitle?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      <div className="text-slate-600">{icon ?? <Clock className="h-8 w-8" />}</div>
      <p className="text-sm font-medium text-slate-400">{title}</p>
      {subtitle && <p className="max-w-sm text-xs text-slate-600">{subtitle}</p>}
    </div>
  );
}

export function Toast({ message, tone = 'info', onClose }: { message: string; tone?: 'info' | 'success' | 'error'; onClose?: () => void }) {
  const tones = {
    info: 'border-cyan-500/40 bg-cyan-950/80 text-cyan-100',
    success: 'border-emerald-500/40 bg-emerald-950/80 text-emerald-100',
    error: 'border-red-500/40 bg-red-950/80 text-red-100',
  };
  return (
    <div className={`fixed bottom-4 right-4 z-[60] flex items-center gap-2 rounded-md border px-4 py-2.5 text-sm shadow-lg ${tones[tone]}`}>
      {tone === 'success' && <CheckCircle2 className="h-4 w-4" />}
      {tone === 'error' && <XCircle className="h-4 w-4" />}
      {message}
      {onClose && (
        <button onClick={onClose} className="ml-2 opacity-70 hover:opacity-100">×</button>
      )}
    </div>
  );
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <button
      type="button"
      className="btn-ghost !px-2 !py-1 text-xs"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch { /* clipboard unavailable */ }
      }}
    >
      {copied ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? 'Copied' : label}
    </button>
  );
}

export function SecretField({
  value,
  onChange,
  placeholder,
  autoComplete = 'off',
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoComplete?: string;
}) {
  const [show, setShow] = React.useState(false);
  return (
    <div className="relative">
      <input
        className="input pr-10"
        type={show ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
        onClick={() => setShow(!show)}
        tabIndex={-1}
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

export function Table({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-700/40">
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  );
}

export function money(n: unknown, currency = 'KES'): string {
  const v = Number(n ?? 0);
  return `${currency} ${v.toLocaleString('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function timeAgo(iso: string | Date | null | undefined): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  const diff = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diff < 10) return 'just now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function fmtDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

export function fmtCountdown(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
