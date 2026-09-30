import type { Metadata } from 'next';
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
    </main>
  );
}
