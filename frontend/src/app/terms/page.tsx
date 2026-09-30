import type { Metadata } from 'next';
import Link from 'next/link';
import { Logo } from '@/components/ui/Logo';

export const metadata: Metadata = { title: 'Terms of Service' };

export default function TermsPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <Logo href="/login" />
      <h1 className="mt-8 text-2xl font-semibold tracking-tight">Terms of Service</h1>
      <p className="mt-2 text-sm text-muted">Last updated: 30 September 2026</p>
      <div className="prose-mail mt-8">
        <p>MailFlow is a demonstration of an email scheduling system, provided for evaluation. By using it you agree to these terms.</p>
        <h2>Acceptable use</h2>
        <p>Use MailFlow only with addresses you are allowed to contact. Do not use it to send spam, harassment or unlawful content. Messages are delivered to Ethereal test mailboxes, not real inboxes.</p>
        <h2>Availability</h2>
        <p>The service is provided as is, without warranties. It may be changed, reset or taken offline at any time, and scheduled data may be removed.</p>
        <h2>Your data</h2>
        <p>How data is handled is described in the <Link href="/privacy">Privacy Policy</Link>.</p>
        <h2>Contact</h2>
        <p>Questions: <a href="mailto:raktimchandra26@gmail.com">raktimchandra26@gmail.com</a>.</p>
      </div>
      <p className="mt-10 text-sm">
        <Link href="/login" className="text-brand hover:underline">Back to MailFlow</Link>
      </p>
    </main>
  );
}
