'use client';
/**
 * Workstation monitoring grid + remote control actions.
 * Command results (queued/delivered/acknowledged/unreachable) are shown
 * honestly - a lock is never reported as done before agent acknowledgement.
 */
import React, { useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Lock, Unlock, Plus, Search, Siren, Wrench, RefreshCw, Monitor,
  WifiOff, KeyRound, Trash2, ChevronDown,
} from 'lucide-react';
import { api, ApiError } from '@lib/client';
import {
  Badge, Button, Input, Select, Modal, Field, ConfirmDialog, Toast,
  StatusDot, timeAgo, fmtCountdown, EmptyState, CopyButton,
} from '@components/ui';

interface Ws {
  id: string;
  code: string;
  name: string;
  operating_system: string;
  status: string;
  online: boolean;
  last_heartbeat_at: string | null;
  agent_version: string | null;
  device_public_id: string | null;
  device_status: string | null;
  session_id: string | null;
  session_status: string | null;
  session_expires_at: string | null;
  pending_request_id: string | null;
  pending_request_status: string | null;
  pending_duration: number | null;
  pending_amount: number | null;
  pending_commands: number;
}

const statusTone: Record<string, 'green' | 'cyan' | 'grey' | 'red' | 'amber'> = {
  available: 'green', occupied: 'cyan', locked: 'grey', offline: 'red', maintenance: 'amber',
};

export function WorkstationGrid({
  items, role, permissions,
}: {
  items: Ws[];
  role: 'owner' | 'attendant';
  permissions: Record<string, boolean>;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState('all');
  const [osFilter, setOsFilter] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);
  const [lockAllOpen, setLockAllOpen] = useState(false);
  const [lockAllLoading, setLockAllLoading] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [tokenResult, setTokenResult] = useState<{ token: string; expires_at: string } | null>(null);
  const [regForm, setRegForm] = useState({ code: '', name: '', operating_system: 'linux', location_label: '' });

  const isOwner = role === 'owner';
  const canLock = isOwner || permissions.lock_workstations === true;
  const canUnlock = isOwner || permissions.unlock_workstations === true;

  const refresh = useCallback(() => router.refresh(), [router]);

  async function cmd(wsId: string, command: string, label: string) {
    setBusy(wsId + command);
    try {
      const res = await api<{ command_status: string; reachable: boolean }>(
        `/api/workstations/${wsId}/command`,
        { body: { command } },
      );
      if (!res.reachable) {
        setToast({ msg: `${label}: workstation offline - command queued for when it reconnects`, tone: 'info' });
      } else {
        setToast({ msg: `${label}: command ${res.command_status} - awaiting agent acknowledgement`, tone: 'success' });
      }
      refresh();
    } catch (err) {
      setToast({
        msg: err instanceof ApiError
          ? (err.message === 'session_active_use_session_controls'
              ? 'A session is active - use session controls instead.'
              : `Failed: ${err.message}`)
          : 'Command failed',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  async function lockAll() {
    setLockAllLoading(true);
    try {
      const res = await api<{ total: number; queued: number; unreachable: number }>(
        '/api/workstations/lock-all',
        { body: { confirm: true } },
      );
      setToast({
        msg: `Emergency lock: ${res.queued}/${res.total} queued, ${res.unreachable} unreachable`,
        tone: res.unreachable > 0 ? 'info' : 'success',
      });
      setLockAllOpen(false);
      refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Lock all failed', tone: 'error' });
    } finally {
      setLockAllLoading(false);
    }
  }

  async function issueToken(wsId: string) {
    setBusy('token' + wsId);
    try {
      const res = await api<{ token: string; expires_at: string }>(
        `/api/workstations/${wsId}/register-token`, { body: {} },
      );
      setTokenResult(res);
      refresh();
    } catch (err) {
      setToast({
        msg: err instanceof ApiError
          ? (err.message === 'device_already_registered' ? 'Device already registered - revoke it first.' : err.message)
          : 'Failed',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  async function registerWs(e: React.FormEvent) {
    e.preventDefault();
    setBusy('register');
    try {
      await api('/api/workstations', {
        body: {
          code: regForm.code,
          name: regForm.name || regForm.code,
          operating_system: regForm.operating_system,
          location_label: regForm.location_label || undefined,
        },
      });
      setRegisterOpen(false);
      setRegForm({ code: '', name: '', operating_system: 'linux', location_label: '' });
      setToast({ msg: 'Workstation registered - generate an install token next', tone: 'success' });
      refresh();
    } catch (err) {
      setToast({
        msg: err instanceof ApiError
          ? (err.message === 'workstation_code_taken' ? 'That code is already used.' : err.message)
          : 'Registration failed',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  async function removeWs(ws: Ws) {
    if (!confirm(`Remove ${ws.code}? This revokes its device credentials.`)) return;
    try {
      await api(`/api/workstations/${ws.id}`, { method: 'DELETE' });
      setToast({ msg: `${ws.code} removed`, tone: 'success' });
      refresh();
    } catch (err) {
      setToast({ msg: err instanceof ApiError ? err.message : 'Remove failed', tone: 'error' });
    }
  }

  const filtered = items.filter((w) => {
    if (filter !== 'all' && w.status !== filter) return false;
    if (osFilter && w.operating_system !== osFilter) return false;
    if (search) {
      const s = search.toLowerCase();
      if (!w.code.toLowerCase().includes(s) && !w.name.toLowerCase().includes(s)) return false;
    }
    return true;
  });

  const counts = items.reduce((a, w) => ({ ...a, [w.status]: (a[w.status] ?? 0) + 1 }), {} as Record<string, number>);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Workstations</h1>
          <p className="text-xs text-slate-500">
            {items.length} registered · {counts.available ?? 0} available · {counts.occupied ?? 0} occupied
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="danger" onClick={() => setLockAllOpen(true)} disabled={!canLock}>
            <Siren className="h-4 w-4" /> Emergency lock all
          </Button>
          {isOwner && (
            <Button variant="primary" onClick={() => setRegisterOpen(true)}>
              <Plus className="h-4 w-4" /> Register workstation
            </Button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
          <Input
            className="pl-8 sm:w-56"
            placeholder="Search code or name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex rounded-md border border-slate-700/60">
          {['all', 'available', 'occupied', 'locked', 'offline', 'maintenance'].map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 text-xs capitalize transition-colors ${
                filter === f ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {f} {f !== 'all' ? (counts[f] ?? 0) : items.length}
            </button>
          ))}
        </div>
        <Select className="w-36" value={osFilter} onChange={(e) => setOsFilter(e.target.value)}>
          <option value="">All operating systems</option>
          <option value="windows">Windows</option>
          <option value="linux">Linux</option>
          <option value="macos">macOS</option>
          <option value="other">Other</option>
        </Select>
      </div>

      {/* Grid */}
      {filtered.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<Monitor className="h-8 w-8" />}
            title="No workstations match"
            subtitle={items.length === 0 ? 'Register your first computer to get started.' : 'Adjust your filters.'}
          />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((w) => (
            <div key={w.id} className="panel flex flex-col gap-2.5 p-3.5">
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">{w.code}</span>
                    <Badge tone={statusTone[w.status] ?? 'grey'}>{w.status}</Badge>
                    {w.pending_commands > 0 && (
                      <Badge tone="amber" className="animate-pulse">{w.pending_commands} cmd</Badge>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-slate-500">{w.name}</div>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <StatusDot status={w.online ? 'online' : 'offline'} />
                  {w.online ? 'online' : 'offline'}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-500">
                <span>OS: <span className="text-slate-400">{w.operating_system}</span></span>
                <span>Agent: <span className="text-slate-400">{w.agent_version ?? '—'}</span></span>
                <span className="col-span-2">
                  Heartbeat: <span className="text-slate-400">{timeAgo(w.last_heartbeat_at)}</span>
                </span>
              </div>

              {/* Session / request strip */}
              {w.session_id && (
                <div className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-cyan-200">Session {w.session_status}</span>
                    <span className="font-mono font-semibold text-cyan-100">
                      {w.session_expires_at
                        ? fmtCountdown(Math.max(0, (new Date(w.session_expires_at).getTime() - Date.now()) / 1000))
                        : '—'}
                    </span>
                  </div>
                </div>
              )}
              {w.pending_request_id && !w.session_id && (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200">
                  {w.pending_request_status === 'mpesa_pending' ? 'M-Pesa pending' : 'Awaiting cash approval'}
                  {w.pending_duration ? ` · ${w.pending_duration} min` : ''}
                </div>
              )}
              {!w.session_id && !w.pending_request_id && w.device_status !== 'active' && (
                <div className="rounded-md border border-slate-600/50 bg-slate-800/40 px-2.5 py-1.5 text-[11px] text-slate-400">
                  No agent registered - generate an install token
                </div>
              )}

              {/* Actions */}
              <div className="mt-auto flex flex-wrap gap-1.5">
                <Button
                  className="!px-2.5 !py-1.5 text-xs"
                  variant="secondary"
                  disabled={!canLock || busy !== null}
                  loading={busy === w.id + 'LOCK'}
                  onClick={() => cmd(w.id, 'LOCK', 'Lock')}
                >
                  <Lock className="h-3.5 w-3.5" /> Lock
                </Button>
                <Button
                  className="!px-2.5 !py-1.5 text-xs"
                  variant="secondary"
                  disabled={!canUnlock || !!w.session_id || busy !== null}
                  loading={busy === w.id + 'UNLOCK'}
                  onClick={() => cmd(w.id, 'UNLOCK', 'Unlock')}
                >
                  <Unlock className="h-3.5 w-3.5" /> Unlock
                </Button>
                <Button
                  className="!px-2.5 !py-1.5 text-xs"
                  variant="ghost"
                  disabled={busy !== null}
                  loading={busy === w.id + 'SYNC_STATE'}
                  onClick={() => cmd(w.id, 'SYNC_STATE', 'Sync')}
                  title="Request state synchronisation"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
                {isOwner && (
                  <>
                    <Button
                      className="!px-2.5 !py-1.5 text-xs"
                      variant="ghost"
                      disabled={busy !== null}
                      loading={busy === 'token' + w.id}
                      onClick={() => issueToken(w.id)}
                      title="Generate agent install token"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      className="!px-2 !py-1.5 text-xs"
                      variant="ghost"
                      onClick={() => removeWs(w)}
                      title="Remove workstation"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Emergency lock-all confirm */}
      <ConfirmDialog
        open={lockAllOpen}
        danger
        title="Emergency lock all workstations?"
        message={
          <>
            This terminates every active session and queues a LOCK command to each
            connected workstation. Unreachable machines stay queued until they reconnect.
          </>
        }
        confirmLabel="Lock everything"
        loading={lockAllLoading}
        onConfirm={lockAll}
        onCancel={() => setLockAllOpen(false)}
      />

      {/* Register workstation */}
      <Modal open={registerOpen} onClose={() => setRegisterOpen(false)} title="Register workstation">
        <form onSubmit={registerWs} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Code" hint="Shown to customers, e.g. PC-01">
              <Input
                required value={regForm.code}
                onChange={(e) => setRegForm({ ...regForm, code: e.target.value.toUpperCase() })}
                placeholder="PC-01" pattern="[A-Za-z0-9][A-Za-z0-9_-]{1,31}"
              />
            </Field>
            <Field label="Name">
              <Input
                value={regForm.name}
                onChange={(e) => setRegForm({ ...regForm, name: e.target.value })}
                placeholder="Front desk machine"
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Operating system">
              <Select
                value={regForm.operating_system}
                onChange={(e) => setRegForm({ ...regForm, operating_system: e.target.value })}
              >
                <option value="linux">Linux</option>
                <option value="windows">Windows</option>
                <option value="macos">macOS</option>
                <option value="other">Other</option>
              </Select>
            </Field>
            <Field label="Location label">
              <Input
                value={regForm.location_label}
                onChange={(e) => setRegForm({ ...regForm, location_label: e.target.value })}
                placeholder="Window seat"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setRegisterOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy === 'register'}>Register</Button>
          </div>
        </form>
      </Modal>

      {/* Install token */}
      <Modal
        open={!!tokenResult}
        onClose={() => setTokenResult(null)}
        title="Agent install token (shown once)"
      >
        {tokenResult && (
          <div className="space-y-3">
            <p className="text-sm text-slate-400">
              Run this on the workstation within 30 minutes:
            </p>
            <pre className="overflow-x-auto rounded-md border border-slate-700 bg-black/50 p-3 text-xs text-cyan-200">
{`cyberdeck-agent register \\
  --server ${location.origin} \\
  --token ${tokenResult.token}`}
            </pre>
            <div className="flex items-center gap-2">
              <CopyButton value={`cyberdeck-agent register --server ${location.origin} --token ${tokenResult.token}`} label="Copy command" />
              <span className="text-xs text-slate-600">
                expires {new Date(tokenResult.expires_at).toLocaleTimeString()}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              The agent stores its unique device secret locally; the server keeps only a hash.
            </p>
          </div>
        )}
      </Modal>

      {toast && (
        <Toast message={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />
      )}
    </div>
  );
}
