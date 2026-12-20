'use client';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError } from '@lib/client';
import { Button, Input, Field, Toast } from '@components/ui';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api<{
        user: { platform_role: string | null };
        default_tenant: string | null;
      }>('/api/auth/login', { body: { email, password } });
      if (res.user.platform_role === 'platform_super_admin' && params.get('admin') === '1') {
        router.push('/admin');
      } else if (res.default_tenant) {
        router.push('/dashboard');
      } else {
        router.push('/dashboard');
      }
      router.refresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'login_failed';
      setError(
        msg === 'invalid_credentials' ? 'Invalid email or password.'
        : msg === 'account_locked' ? 'Account temporarily locked after repeated failures. Try again later.'
        : 'Something went wrong. Please try again.',
      );
      setLoading(false);
    }
  }

  return (
    <div>
      <h1 className="mb-1 text-lg font-semibold text-white">Sign in</h1>
      <p className="mb-5 text-sm text-slate-500">Access your business command centre.</p>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <Input
            type="email" required autoComplete="email" value={email}
            onChange={(e) => setEmail(e.target.value)} placeholder="you@business.co.ke"
          />
        </Field>
        <Field label="Password">
          <Input
            type="password" required autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} placeholder="••••••••"
          />
        </Field>
        {error && <p className="text-sm text-red-400">{error}</p>}
        {info && <p className="text-sm text-emerald-400">{info}</p>}
        <Button type="submit" variant="primary" loading={loading} className="w-full">
          Sign in
        </Button>
      </form>
      <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
        <Link href="/recover" className="hover:text-cyan-400">Forgot password?</Link>
        <Link href="/register" className="hover:text-cyan-400">Register a business</Link>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="text-sm text-slate-500">Loading…</div>}>
      <LoginForm />
    </Suspense>
  );
}
