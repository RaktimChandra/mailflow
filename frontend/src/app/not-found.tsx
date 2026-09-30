import Link from 'next/link';
import { Logo } from '@/components/ui/Logo';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <Logo />
      <h1 className="text-lg font-semibold">This page does not exist</h1>
      <p className="text-sm text-muted">The link may be old, or the email may belong to another account.</p>
      <Link href="/scheduled" className="btn-primary">
        Go to scheduled emails
      </Link>
    </main>
  );
}
