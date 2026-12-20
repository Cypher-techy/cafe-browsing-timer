'use client';
import { useState, use } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@lib/client';
import { Button, Input, Field } from '@components/ui';

export default function AcceptInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api('/api/auth/accept-invite', {
        body: { token, full_name: fullName, password },
      });
      router.push('/dashboard');
      router.refresh();
    } catch (err) {
      setError(
        err instanceof ApiError && err.message === 'invalid_or_expired_invitation'
          ? 'This invitation is invalid, already used or expired.'
          : 'Could not accept invitation. Check your details (password min 8 characters).',
      );
      setLoading(false);
    }
  }

  return (
    <div>
      <h1 className="mb-1 text-lg font-semibold text-white">Join as an attendant</h1>
      <p className="mb-5 text-sm text-slate-500">
        Set your name and password to accept this staff invitation.
      </p>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Full name">
          <Input required value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </Field>
        <Field label="Password" hint="Minimum 8 characters">
          <Input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <Button type="submit" variant="primary" loading={loading} className="w-full">
          Accept invitation
        </Button>
      </form>
      <p className="mt-4 text-center text-xs text-slate-500">
        <Link href="/login" className="hover:text-cyan-400">Back to sign in</Link>
      </p>
    </div>
  );
}
