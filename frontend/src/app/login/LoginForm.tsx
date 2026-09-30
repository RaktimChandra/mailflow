'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { mutate } from 'swr';
import { GoogleIcon } from '@/components/ui/GoogleIcon';
import { Spinner } from '@/components/ui/Spinner';
import { post, type ApiError } from '@/lib/api';

const MESSAGES: Record<string, string> = {
  google_cancelled: 'Google sign-in was cancelled.',
  google_failed: 'Google sign-in did not complete. Try again.',
  google_session_expired: 'The sign-in link expired. Start again.',
  google_email_unverified: 'Your Google account email is not verified.',
  google_not_configured: 'Google sign-in is not configured on this server. Use email and password.',
  session_expired: 'Your session ended. Sign in again.',
};

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState<'google' | 'form' | null>(null);
  const [error, setError] = useState<string | null>(() => MESSAGES[params.get('error') ?? ''] ?? null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setPending('form');
    setError(null);
    try {
      if (mode === 'login') await post('/auth/login', { email, password });
      else await post('/auth/register', { name, email, password });
      await mutate('/auth/me');
      router.replace('/scheduled');
    } catch (err) {
      setError((err as ApiError).message);
      setPending(null);
    }
  };

  return (
    <div className="w-full max-w-[420px] rounded-2xl border border-line bg-white px-6 py-8 shadow-sm sm:px-8">
      <h1 className="text-center text-2xl font-semibold tracking-tight">{mode === 'login' ? 'Login' : 'Create your account'}</h1>

      {/* A plain link: Google OAuth is a full-page redirect handled by the API. */}
      <a
        href="/api/auth/google"
        onClick={() => setPending('google')}
        className="btn mt-7 w-full bg-brand-soft py-3 text-ink hover:bg-brand-soft/70"
      >
        {pending === 'google' ? <Spinner /> : <GoogleIcon />}
        Login with Google
      </a>

      <div className="my-6 flex items-center gap-3 text-xs text-faint">
        <span className="h-px flex-1 bg-line" />
        or {mode === 'login' ? 'sign in' : 'sign up'} through email
        <span className="h-px flex-1 bg-line" />
      </div>

      <form onSubmit={submit} className="space-y-3" noValidate>
        {mode === 'register' ? (
          <label className="block">
            <span className="sr-only">Full name</span>
            <input className="field py-2.5" placeholder="Full name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
        ) : null}
        <label className="block">
          <span className="sr-only">Email ID</span>
          <input className="field py-2.5" type="email" placeholder="Email ID" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="block">
          <span className="sr-only">Password</span>
          <input
            className="field py-2.5"
            type="password"
            placeholder="Password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={mode === 'register' ? 8 : undefined}
            required
          />
        </label>

        {error ? (
          <p role="alert" className="rounded-lg bg-failed-soft px-3 py-2 text-sm text-failed">
            {error}
          </p>
        ) : null}

        <button type="submit" disabled={pending !== null} className="btn-primary w-full py-3">
          {pending === 'form' ? <Spinner /> : null}
          {mode === 'login' ? 'Login' : 'Create account'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-muted">
        {mode === 'login' ? 'New here? ' : 'Already have an account? '}
        <button
          type="button"
          onClick={() => {
            setMode(mode === 'login' ? 'register' : 'login');
            setError(null);
          }}
          className="font-medium text-brand hover:underline"
        >
          {mode === 'login' ? 'Create an account' : 'Log in'}
        </button>
      </p>
    </div>
  );
}
