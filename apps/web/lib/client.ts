'use client';
/** Client-side fetch helper: JSON in/out, tenant header, error shape. */

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function tenantHeaders(): Record<string, string> {
  const t = typeof document !== 'undefined'
    ? document.cookie.split('; ').find((c) => c.startsWith('cd_tenant='))?.split('=')[1]
    : null;
  const h: Record<string, string> = {};
  if (t) h['x-tenant-id'] = decodeURIComponent(t);
  return h;
}

export async function api<T = unknown>(
  path: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const res = await fetch(path, {
    method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
    headers: {
      ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...tenantHeaders(),
      ...(options.headers ?? {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!res.ok) {
    throw new ApiError(data?.error ?? `http_${res.status}`, res.status, data?.details);
  }
  return data as T;
}

export async function apiForm<T = unknown>(path: string, form: FormData): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: tenantHeaders(),
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error ?? `http_${res.status}`, res.status);
  return data as T;
}
