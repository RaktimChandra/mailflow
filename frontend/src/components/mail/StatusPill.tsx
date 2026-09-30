import { Ban, Clock, Hourglass, Send } from 'lucide-react';
import { pillTime } from '@/lib/format';
import type { EmailListItem } from '@/lib/types';

/**
 * Orange clock pill for upcoming sends and grey pill for delivered mail, as in
 * the Figma. "Rate limited" and "Failed" reuse the same shape with their own colour.
 */
export function StatusPill({ email }: { email: Pick<EmailListItem, 'status' | 'nextAttemptAt' | 'sentAt' | 'finishedAt'> }) {
  const base = 'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium';
  switch (email.status) {
    case 'sent':
      return (
        <span className={`${base} bg-sent-soft text-sent`}>
          <Send className="size-3.5" aria-hidden="true" />
          Sent {email.sentAt ? pillTime(email.sentAt) : ''}
        </span>
      );
    case 'failed':
      return (
        <span className={`${base} bg-failed-soft text-failed`}>
          <Ban className="size-3.5" aria-hidden="true" />
          Failed
        </span>
      );
    case 'throttled':
      return (
        <span className={`${base} bg-throttled-soft text-throttled`} title="Moved to the next hour because an hourly limit was reached">
          <Hourglass className="size-3.5" aria-hidden="true" />
          Rate limited, {pillTime(email.nextAttemptAt)}
        </span>
      );
    case 'sending':
      return (
        <span className={`${base} bg-scheduled-soft text-scheduled`}>
          <Send className="size-3.5 animate-pulse" aria-hidden="true" />
          Sending
        </span>
      );
    default:
      return (
        <span className={`${base} bg-scheduled-soft text-scheduled`}>
          <Clock className="size-3.5" aria-hidden="true" />
          {pillTime(email.nextAttemptAt)}
        </span>
      );
  }
}
