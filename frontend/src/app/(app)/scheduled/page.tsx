import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MailboxView } from '@/components/mail/MailboxView';

export const metadata: Metadata = { title: 'Scheduled' };

export default function ScheduledPage() {
  return (
    <Suspense>
      <MailboxView view="scheduled" />
    </Suspense>
  );
}
