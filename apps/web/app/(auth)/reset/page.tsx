'use client';
import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError } from '@lib/client';
import { Button, Input, Field } from '@components/ui';

function ResetForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [token, setToken] = useState(params.get('token') ?? '');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api('/api/auth/reset', { body: { token, password } });
      router.push('/login?reset=1');
    } catch (err) {
      setError(
        err instanceof ApiError && err.message === 'invalid_or_expired_token'
          ? 'This reset link is invalid or has expired.'
          : 'Reset failed. Please try again.',
      );
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Reset token">
        <Input required value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste token" />
      </Field>
      <Field label="New password" hint="Minimum 8 characters">
        <Input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <Button type="submit" variant="primary" loading={loading} className="w-full">
        Set new password
      </Button>
    </form>
  );
}

export default function ResetPage() {
  return (
    <div>
      <h1 className="mb-1 text-lg font-semibold text-white">Choose a new password</h1>
      <p className="mb-5 text-sm text-slate-500">Enter your reset token and a new password.</p>
      <Suspense>
        <ResetForm />
      </Suspense>
      <p className="mt-4 text-center text-xs text-slate-500">
        <Link href="/login" className="hover:text-cyan-400">Back to sign in</Link>
      </p>
    </div>
  );
}
