'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@lib/client';
import { Button, Input, Field } from '@components/ui';

export default function RecoverPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ dev_token?: string | null }>('/api/auth/recover', { body: { email } });
      setDone(true);
      setDevToken(res.dev_token ?? null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <h1 className="mb-1 text-lg font-semibold text-white">Reset password</h1>
      <p className="mb-5 text-sm text-slate-500">
        We&apos;ll send a reset link to your email address.
      </p>
      {!done ? (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email">
            <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {error && <p className="text-sm text-red-400">{error}</p>}
          <Button type="submit" variant="primary" loading={loading} className="w-full">
            Send reset link
          </Button>
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-400">
            If an account exists for that address, a reset link has been sent.
          </p>
          {devToken && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
              <p className="mb-1.5 font-semibold">Development mode</p>
              <p className="mb-2">Email delivery is not configured, so your reset token is:</p>
              <code className="block break-all rounded bg-black/40 p-2 text-amber-100">{devToken}</code>
              <Link href={`/reset?token=${devToken}`} className="mt-2 inline-block text-cyan-300 underline">
                Continue to set new password
              </Link>
            </div>
          )}
        </div>
      )}
      <p className="mt-4 text-center text-xs text-slate-500">
        <Link href="/login" className="hover:text-cyan-400">Back to sign in</Link>
      </p>
    </div>
  );
}
