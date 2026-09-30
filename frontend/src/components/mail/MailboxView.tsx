'use client';

import { Check, Filter, Inbox, RotateCw, Search, Send, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { mutate as globalMutate } from 'swr';
import { MobileMenuButton } from '@/components/AppShell';
import { EmptyState, ErrorState, RowSkeleton } from '@/components/ui/States';
import { Spinner } from '@/components/ui/Spinner';
import { patch, type ApiError } from '@/lib/api';
import { useEmailPages, useSearch, type ListFilter } from '@/lib/hooks';
import type { EmailListItem, EmailStatus, MailView } from '@/lib/types';
import { EmailRow } from './EmailRow';

const FILTERS: Record<MailView, { label: string; status?: EmailStatus }[]> = {
  scheduled: [{ label: 'All scheduled' }, { label: 'Waiting', status: 'scheduled' }, { label: 'Rate limited', status: 'throttled' }, { label: 'Sending now', status: 'sending' }],
  sent: [{ label: 'All sent' }, { label: 'Delivered', status: 'sent' }, { label: 'Failed', status: 'failed' }],
};

const SLACK_RESULT: Record<string, [kind: 'success' | 'error', message: string]> = {
  connected: ['success', 'Slack connected. Rate-limit alerts will arrive in the channel you picked.'],
  cancelled: ['error', 'Slack connection was cancelled.'],
  expired: ['error', 'The Slack connection link expired. Try connecting again.'],
  failed: ['error', 'Slack could not be connected. Try again.'],
  not_configured: ['error', 'Slack is not configured on this server.'],
};

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function MailboxView({ view }: { view: MailView }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ListFilter>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const filterRef = useRef<HTMLDivElement>(null);
  const debounced = useDebounced(query, 250);
  const searching = debounced.trim().length > 0;

  const pages = useEmailPages(view, filter);
  const search = useSearch(debounced, view);

  // One-shot toast after returning from Slack's consent screen.
  const params = useSearchParams();
  const router = useRouter();
  useEffect(() => {
    const result = params.get('slack');
    if (!result) return;
    const [kind, message] = SLACK_RESULT[result] ?? ['error', 'Slack returned an unexpected result.'];
    toast[kind](message);
    void globalMutate('/integrations/slack');
    router.replace(`/${view}`, { scroll: false });
  }, [params, router, view]);

  useEffect(() => {
    if (!filterOpen) return;
    const close = (e: MouseEvent) => !filterRef.current?.contains(e.target as Node) && setFilterOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [filterOpen]);

  const listItems = useMemo(() => pages.data?.flatMap((p) => p.items) ?? [], [pages.data]);
  const items = searching ? (search.data?.items ?? []) : listItems;
  const loading = searching ? search.isLoading && !search.data : pages.isLoading;
  const error: ApiError | undefined = searching ? search.error : pages.error;
  const hasMore = !searching && Boolean(pages.data?.[pages.data.length - 1]?.nextCursor);
  const activeFilter = FILTERS[view].find((f) => f.status === filter.status) ?? FILTERS[view][0]!;

  const refresh = async () => {
    setSpinning(true);
    await Promise.all([searching ? search.mutate() : pages.mutate(), globalMutate('/emails/counts')]);
    setTimeout(() => setSpinning(false), 400);
  };

  const toggleStar = async (email: EmailListItem) => {
    const flip = (list: EmailListItem[]) => list.map((e) => (e.id === email.id ? { ...e, starred: !e.starred } : e));
    // Optimistic: flip locally, roll back if the server disagrees.
    void pages.mutate((data) => data?.map((p) => ({ ...p, items: flip(p.items) })), { revalidate: false });
    try {
      await patch(`/emails/${email.id}`, { starred: !email.starred });
      if (filter.starred) void pages.mutate();
      if (searching) void search.mutate();
    } catch (err) {
      toast.error((err as ApiError).message);
      void pages.mutate();
    }
  };

  const title = view === 'scheduled' ? 'Scheduled' : 'Sent';

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-white/95 px-3 py-3 backdrop-blur md:px-5">
        <MobileMenuButton />
        <h1 className="sr-only">{title}</h1>
        <label className="relative flex-1">
          <span className="sr-only">Search {title.toLowerCase()} emails</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className="field rounded-full bg-subtle pl-9 pr-9 focus:bg-white"
          />
          {query ? (
            <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-faint hover:text-ink" aria-label="Clear search">
              <X className="size-4" />
            </button>
          ) : null}
        </label>

        <div ref={filterRef} className="relative">
          <button
            type="button"
            onClick={() => setFilterOpen((v) => !v)}
            className={`icon-btn ${filter.status || filter.starred ? 'bg-brand-soft text-brand' : ''}`}
            aria-label="Filter emails"
            aria-expanded={filterOpen}
          >
            <Filter className="size-[18px]" />
          </button>
          {filterOpen ? (
            <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-52 rounded-xl border border-line bg-white p-1 shadow-lg shadow-black/5">
              {FILTERS[view].map((f) => (
                <button
                  key={f.label}
                  type="button"
                  role="menuitemradio"
                  aria-checked={filter.status === f.status}
                  onClick={() => {
                    setFilter((cur) => ({ ...cur, status: f.status }));
                    setFilterOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm text-body hover:bg-subtle"
                >
                  {f.label}
                  {filter.status === f.status ? <Check className="size-4 text-brand" /> : null}
                </button>
              ))}
              <div className="my-1 border-t border-line" />
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={Boolean(filter.starred)}
                onClick={() => setFilter((cur) => ({ ...cur, starred: !cur.starred }))}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm text-body hover:bg-subtle"
              >
                Starred only
                {filter.starred ? <Check className="size-4 text-brand" /> : null}
              </button>
            </div>
          ) : null}
        </div>

        <button type="button" onClick={refresh} className="icon-btn" aria-label="Refresh">
          <RotateCw className={`size-[18px] ${spinning ? 'animate-spin' : ''}`} />
        </button>
      </header>

      {(filter.status || filter.starred) && !searching ? (
        <div className="flex items-center gap-2 border-b border-line px-5 py-2 text-xs text-muted">
          Showing {activeFilter.label.toLowerCase()}
          {filter.starred ? ', starred only' : ''}
          <button type="button" onClick={() => setFilter({})} className="font-medium text-brand hover:underline">
            Clear
          </button>
        </div>
      ) : null}
      {searching && search.data?.engine === 'mysql' ? (
        <p className="border-b border-line px-5 py-2 text-xs text-muted">Full-text search is warming up; showing basic matches.</p>
      ) : null}

      <section className="flex-1">
        {error && items.length === 0 ? (
          <ErrorState message={error.message} onRetry={refresh} />
        ) : loading ? (
          <RowSkeleton />
        ) : items.length === 0 ? (
          searching ? (
            <EmptyState icon={<Search className="size-5" />} title={`No results for "${debounced}"`} body="Try a recipient's name, part of an address, or a word from the subject." />
          ) : filter.status || filter.starred ? (
            <EmptyState icon={<Filter className="size-5" />} title="Nothing matches this filter" body="Clear the filter to see every email in this list." action={<button type="button" className="btn-outline" onClick={() => setFilter({})}>Clear filter</button>} />
          ) : view === 'scheduled' ? (
            <EmptyState icon={<Inbox className="size-5" />} title="No emails scheduled" body="Compose a message and pick when it goes out. Upcoming sends appear here with their exact time." action={<Link href="/compose" className="btn-primary">Compose email</Link>} />
          ) : (
            <EmptyState icon={<Send className="size-5" />} title="Nothing sent yet" body="Emails move here once they are delivered, along with anything that could not be sent." />
          )
        ) : (
          <>
            <ul className="md:divide-y-0">
              {items.map((email) => (
                <EmailRow key={email.id} email={email} highlight={searching ? search.data?.highlights[email.id] : undefined} onToggleStar={toggleStar} />
              ))}
            </ul>
            {hasMore ? (
              <div className="flex justify-center py-6">
                <button type="button" onClick={() => pages.setSize(pages.size + 1)} disabled={pages.isValidating} className="btn-ghost border border-line">
                  {pages.isValidating ? <Spinner /> : null}
                  Load more
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
