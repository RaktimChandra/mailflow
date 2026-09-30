import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MailboxView } from '@/components/mail/MailboxView';

export const metadata: Metadata = { title: 'Sent' };

export default function SentPage() {
  return (
    <Suspense>
      <MailboxView view="sent" />
    </Suspense>
  );
}
