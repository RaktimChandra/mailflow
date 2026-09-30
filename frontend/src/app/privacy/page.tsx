import type { Metadata } from 'next';
import Link from 'next/link';
import { Logo } from '@/components/ui/Logo';

export const metadata: Metadata = { title: 'Privacy Policy' };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <Logo href="/login" />
      <h1 className="mt-8 text-2xl font-semibold tracking-tight">Privacy Policy</h1>
      <p className="mt-2 text-sm text-muted">Last updated: 30 September 2026</p>
      <div className="prose-mail mt-8">
        <p>MailFlow is an email scheduling application built and operated by Raktim Chandra. This page explains what data it handles and why.</p>
        <h2>What we collect</h2>
        <p>When you sign in with Google we receive your name, email address and profile picture. They are used only to create your account and show who is signed in. MailFlow does not request access to your Gmail, contacts or any other Google data.</p>
        <p>We store the emails you schedule (recipients, subject and message), their delivery status and, if you connect Slack, the incoming webhook for the channel you choose.</p>
        <h2>How it is stored</h2>
        <p>Data is kept in a database on a private server. Slack credentials and mailbox passwords are encrypted at rest, and sessions use secure, http-only cookies.</p>
        <h2>What we never do</h2>
        <p>We do not sell or share your data, show ads, or use it for anything other than the features you use. Emails are sent through Ethereal test mailboxes and are not delivered to real inboxes.</p>
        <h2>Deleting your data</h2>
        <p>You can disconnect Slack at any time from the sidebar. To delete your account and everything linked to it, email <a href="mailto:raktimchandra26@gmail.com">raktimchandra26@gmail.com</a>.</p>
      </div>
      <p className="mt-10 text-sm">
        <Link href="/login" className="text-brand hover:underline">Back to MailFlow</Link>
      </p>
    </main>
  );
}
