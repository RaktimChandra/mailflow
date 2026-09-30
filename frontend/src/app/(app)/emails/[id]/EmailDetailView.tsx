'use client';

import { ArrowLeft, ExternalLink, Star } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import { toast } from 'sonner';
import { MobileMenuButton } from '@/components/AppShell';
import { EmailBody } from '@/components/mail/EmailBody';
import { StatusPill } from '@/components/mail/StatusPill';
import { Avatar } from '@/components/ui/Avatar';
import { ErrorState } from '@/components/ui/States';
import { Spinner } from '@/components/ui/Spinner';
import { fetcher, patch, type ApiError } from '@/lib/api';
import { fullDateTime } from '@/lib/format';
import type { EmailDetail } from '@/lib/types';

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-ink">{children}</dd>
    </div>
  );
}

export function EmailDetailView({ id }: { id: string }) {
  const router = useRouter();
  const { data, error, isLoading, mutate } = useSWR<EmailDetail, ApiError>(`/emails/${id}`, fetcher, {
    refreshInterval: (latest) => (latest && !latest.finishedAt ? 5_000 : 0),
  });

  const toggleStar = async () => {
    if (!data) return;
    void mutate({ ...data, starred: !data.starred }, { revalidate: false });
    try {
      await patch(`/emails/${id}`, { starred: !data.starred });
    } catch (err) {
      toast.error((err as ApiError).message);
      void mutate();
    }
  };

  const back = () => (window.history.length > 1 ? router.back() : router.push(data?.finishedAt ? '/sent' : '/scheduled'));

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-white/95 px-3 py-3 backdrop-blur md:px-5">
        <MobileMenuButton />
        <button type="button" onClick={back} className="icon-btn" aria-label="Back">
          <ArrowLeft className="size-5" />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{data?.subject ?? 'Email'}</h1>
        {data ? (
          <button type="button" onClick={toggleStar} className="icon-btn" aria-pressed={data.starred} aria-label={data.starred ? 'Remove star' : 'Star email'}>
            <Star className={`size-[18px] ${data.starred ? 'fill-star text-star' : ''}`} />
          </button>
        ) : null}
      </header>

      {isLoading ? (
        <div className="flex justify-center py-24 text-muted">
          <Spinner className="size-6" />
        </div>
      ) : error ? (
        error.status === 404 ? (
          <div className="px-6 py-20 text-center">
            <p className="font-semibold">Email not found</p>
            <p className="mt-1 text-sm text-muted">It may have been removed, or it belongs to another account.</p>
            <Link href="/scheduled" className="btn-outline mt-5">Back to scheduled</Link>
          </div>
        ) : (
          <ErrorState message={error.message} onRetry={() => mutate()} />
        )
      ) : data ? (
        <div className="mx-auto grid max-w-5xl gap-8 px-5 py-6 lg:grid-cols-[1fr_260px]">
          <article className="min-w-0">
            <div className="flex flex-wrap items-start gap-3">
              <Avatar name={data.senderName} size={40} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">
                  {data.senderName} <span className="font-normal text-muted">&lt;{data.senderEmail}&gt;</span>
                </p>
                <p className="text-sm text-muted">To: {data.recipient}</p>
              </div>
              <StatusPill email={data} />
            </div>

            {data.status === 'failed' && data.lastError ? (
              <p role="alert" className="mt-5 rounded-lg bg-failed-soft px-4 py-3 text-sm text-failed">
                Not delivered: {data.lastError}
              </p>
            ) : null}
            {data.status === 'throttled' ? (
              <p className="mt-5 rounded-lg bg-throttled-soft px-4 py-3 text-sm text-throttled">
                An hourly sending limit was reached, so this email moved to the next available slot. It keeps its place in line.
              </p>
            ) : null}

            <h2 className="mt-6 text-xl font-semibold tracking-tight">{data.subject}</h2>
            <div className="mt-4 rounded-[var(--radius-card)] border border-line px-5 py-4">
              <EmailBody html={data.bodyHtml} />
            </div>
          </article>

          <aside className="space-y-5 lg:border-l lg:border-line lg:pl-6">
            <dl className="space-y-4">
              <Fact label={data.finishedAt ? 'Originally scheduled' : 'Sends at'}>{fullDateTime(data.finishedAt ? data.scheduledAt : data.nextAttemptAt)}</Fact>
              {data.sentAt ? <Fact label="Delivered">{fullDateTime(data.sentAt)}</Fact> : null}
              {!data.finishedAt && data.nextAttemptAt !== data.scheduledAt ? <Fact label="First planned for">{fullDateTime(data.scheduledAt)}</Fact> : null}
              <Fact label="Send attempts">{data.attempts}</Fact>
              {data.messageId ? <Fact label="Message-ID"><code className="text-xs">{data.messageId}</code></Fact> : null}
            </dl>
            {data.previewUrl ? (
              <a href={data.previewUrl} target="_blank" rel="noopener noreferrer" className="btn-outline w-full">
                Open in Ethereal
                <ExternalLink className="size-4" aria-hidden="true" />
              </a>
            ) : null}
          </aside>
        </div>
      ) : null}
    </div>
  );
}
