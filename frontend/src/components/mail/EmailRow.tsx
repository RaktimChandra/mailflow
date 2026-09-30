'use client';

import { Star } from 'lucide-react';
import Link from 'next/link';
import type { EmailListItem } from '@/lib/types';
import { StatusPill } from './StatusPill';

export interface Highlight {
  subject?: string;
  body?: string;
  recipient?: string;
}

/**
 * One row: "To: recipient", status pill, subject with grey preview, star.
 * Highlight fragments come from Elasticsearch with document text HTML-escaped
 * (encoder: html), so the only markup they can contain is our own <mark>.
 */
export function EmailRow({ email, highlight, onToggleStar }: { email: EmailListItem; highlight?: Highlight; onToggleStar: (email: EmailListItem) => void }) {
  return (
    <li className="group relative">
      <Link
        href={`/emails/${email.id}`}
        className="flex flex-col gap-2 border border-line px-4 py-4 transition-colors hover:bg-subtle max-md:mx-3 max-md:my-2 max-md:rounded-[var(--radius-card)] md:flex-row md:items-center md:gap-4 md:border-x-0 md:border-t-0 md:px-5 md:py-3.5"
      >
        <span className="w-full shrink-0 truncate text-sm text-body md:w-52">
          <span className="text-muted">To: </span>
          {highlight?.recipient ? <span dangerouslySetInnerHTML={{ __html: highlight.recipient }} /> : email.recipient}
        </span>
        <span className="shrink-0 md:w-56">
          <StatusPill email={email} />
        </span>
        <span className="min-w-0 flex-1 truncate pr-10 text-sm">
          {highlight?.subject ? (
            <span className="font-semibold text-ink" dangerouslySetInnerHTML={{ __html: highlight.subject }} />
          ) : (
            <span className="font-semibold text-ink">{email.subject}</span>
          )}
          <span className="text-muted"> - </span>
          {highlight?.body ? (
            <span className="text-muted" dangerouslySetInnerHTML={{ __html: highlight.body }} />
          ) : (
            <span className="text-muted">{email.status === 'failed' && email.lastError ? email.lastError : email.preview}</span>
          )}
        </span>
      </Link>
      <button
        type="button"
        onClick={() => onToggleStar(email)}
        aria-pressed={email.starred}
        aria-label={email.starred ? 'Remove star' : 'Star email'}
        className="icon-btn absolute right-3 top-3 md:top-1/2 md:-translate-y-1/2 max-md:right-5 max-md:top-5"
      >
        <Star className={`size-4 ${email.starred ? 'fill-star text-star' : ''}`} aria-hidden="true" />
      </button>
    </li>
  );
}
