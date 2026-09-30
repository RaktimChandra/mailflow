import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { Logo } from '@/components/ui/Logo';
import { LoginForm } from './LoginForm';

export const metadata: Metadata = { title: 'Login' };

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-subtle px-4 py-10">
      <Logo href="/login" />
      <Suspense>
        <LoginForm />
      </Suspense>
      <nav aria-label="Legal" className="flex gap-5 text-xs text-muted">
        <Link href="/privacy" className="hover:text-ink hover:underline">Privacy Policy</Link>
        <Link href="/terms" className="hover:text-ink hover:underline">Terms of Service</Link>
      </nav>
    </main>
  );
}
