'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@lib/client';
import { Button, Input, Field } from '@components/ui';

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({
    business_name: '', owner_name: '', email: '', phone: '', password: '', location: '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api('/api/auth/register', {
        body: {
          ...form,
          phone: form.phone || undefined,
          location: form.location || undefined,
        },
      });
      router.push('/dashboard');
      router.refresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'failed';
      setError(
        msg === 'email_already_registered' ? 'An account with this email already exists.'
        : msg === 'registration_closed' ? 'Registration is currently closed.'
        : msg === 'validation_failed' ? 'Please check your inputs (password min 8 characters).'
        : 'Registration failed. Please try again.',
      );
      setLoading(false);
    }
  }

  return (
    <div>
      <h1 className="mb-1 text-lg font-semibold text-white">Register your business</h1>
      <p className="mb-5 text-sm text-slate-500">
        Create your cyber cafe account. You become the owner.
      </p>
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Business name">
          <Input required value={form.business_name} onChange={set('business_name')} placeholder="e.g. Sunrise Cyber" />
        </Field>
        <Field label="Your full name">
          <Input required value={form.owner_name} onChange={set('owner_name')} placeholder="Owner name" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Email">
            <Input type="email" required value={form.email} onChange={set('email')} placeholder="you@business.co.ke" />
          </Field>
          <Field label="Phone">
            <Input value={form.phone} onChange={set('phone')} placeholder="07XX XXX XXX" />
          </Field>
        </div>
        <Field label="Location" hint="Town or physical address">
          <Input value={form.location} onChange={set('location')} placeholder="e.g. Nairobi CBD" />
        </Field>
        <Field label="Password" hint="Minimum 8 characters">
          <Input type="password" required minLength={8} value={form.password} onChange={set('password')} placeholder="••••••••" />
        </Field>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <Button type="submit" variant="primary" loading={loading} className="w-full">
          Create account
        </Button>
      </form>
      <p className="mt-4 text-center text-xs text-slate-500">
        Already registered? <Link href="/login" className="text-cyan-400 hover:underline">Sign in</Link>
      </p>
    </div>
  );
}
