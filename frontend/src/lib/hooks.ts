'use client';

import useSWR from 'swr';
import useSWRInfinite from 'swr/infinite';
import { fetcher, type ApiError } from './api';
import type { Counts, EmailPage, EmailStatus, MailView, SearchResult, Sender, SlackStatus, User } from './types';

const LIVE_MS = 5_000;

export function useMe() {
  return useSWR<{ user: User }, ApiError>('/auth/me', fetcher, { shouldRetryOnError: false, revalidateOnFocus: false });
}

export function useCounts() {
  return useSWR<Counts, ApiError>('/emails/counts', fetcher, { refreshInterval: LIVE_MS });
}

export function useSenders() {
  return useSWR<{ items: Sender[] }, ApiError>('/senders', fetcher, { revalidateOnFocus: false });
}

export function useSlack() {
  return useSWR<SlackStatus, ApiError>('/integrations/slack', fetcher);
}

export interface ListFilter {
  status?: EmailStatus | undefined;
  starred?: boolean | undefined;
}

/** Keyset-paginated list that refreshes itself while the tab is open. */
export function useEmailPages(view: MailView, filter: ListFilter) {
  return useSWRInfinite<EmailPage, ApiError>(
    (index, previous) => {
      if (previous && !previous.nextCursor) return null;
      const params = new URLSearchParams({ view, limit: '25' });
      if (filter.status) params.set('status', filter.status);
      if (filter.starred) params.set('starred', 'true');
      if (previous?.nextCursor) params.set('cursor', previous.nextCursor);
      return `/emails?${params}`;
    },
    fetcher,
    { refreshInterval: LIVE_MS, revalidateFirstPage: true, keepPreviousData: true },
  );
}

export function useSearch(query: string, view: MailView) {
  const q = query.trim();
  return useSWR<SearchResult, ApiError>(q ? `/emails/search?${new URLSearchParams({ q, view })}` : null, fetcher, {
    keepPreviousData: true,
  });
}
