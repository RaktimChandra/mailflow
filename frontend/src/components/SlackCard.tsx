'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { ApiError, del, post } from '@/lib/api';
import { useSlack } from '@/lib/hooks';
import { Spinner } from './ui/Spinner';

function SlackMark({ className = 'size-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 54 54" aria-hidden="true">
      <path fill="#E01E5A" d="M19.7 34.1a5.7 5.7 0 1 1-5.7-5.7h5.7v5.7zm2.8 0a5.7 5.7 0 1 1 11.4 0v14.2a5.7 5.7 0 1 1-11.4 0V34.1z" />
      <path fill="#36C5F0" d="M28.2 19.7a5.7 5.7 0 1 1 5.7-5.7v5.7h-5.7zm0 2.9a5.7 5.7 0 1 1 0 11.4H14a5.7 5.7 0 1 1 0-11.4h14.2z" />
      <path fill="#2EB67D" d="M42.6 28.3a5.7 5.7 0 1 1 5.7 5.7h-5.7v-5.7zm-2.9 0a5.7 5.7 0 1 1-11.4 0V14a5.7 5.7 0 1 1 11.4 0v14.3z" />
      <path fill="#ECB22E" d="M28.2 42.6a5.7 5.7 0 1 1-5.7 5.7v-5.7h5.7zm0-2.8a5.7 5.7 0 1 1 0-11.4h14.2a5.7 5.7 0 1 1 0 11.4H28.2z" />
    </svg>
  );
}

/** Rate-limit alerts: connect, test and disconnect Slack without leaving the app. */
export function SlackCard() {
  const { data, error, isLoading, mutate } = useSlack();
  const [busy, setBusy] = useState<'test' | 'disconnect' | null>(null);

  if (isLoading || error || !data) return null;

  if (!data.enabled) {
    return (
      <div className="rounded-xl border border-line px-3 py-3 text-xs text-muted">
        Slack alerts are not set up on this server yet.
      </div>
    );
  }

  if (!data.connected) {
    return (
      <div className="rounded-xl border border-line px-3 py-3">
        <p className="flex items-center gap-2 text-sm font-medium text-ink">
          <SlackMark /> Slack alerts
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted">Get a message when a mailbox reaches its hourly sending limit.</p>
        {/* Full-page navigation: the OAuth hop must leave the SPA. */}
        <a href="/api/integrations/slack/connect" className="btn-outline mt-3 w-full py-1.5 text-xs">
          Connect Slack
        </a>
      </div>
    );
  }

  const sendTest = async () => {
    setBusy('test');
    try {
      await post('/integrations/slack/test');
      toast.success(`Test alert sent to ${data.channelName ?? 'Slack'}`);
    } catch (err) {
      toast.error((err as ApiError).message);
      await mutate();
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      await del('/integrations/slack');
      toast.success('Slack disconnected');
      await mutate();
    } catch (err) {
      toast.error((err as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-xl border border-brand-line bg-brand-soft/60 px-3 py-3">
      <p className="flex items-center gap-2 text-sm font-medium text-ink">
        <SlackMark /> Slack connected
      </p>
      <p className="mt-1 truncate text-xs text-muted" title={`${data.channelName ?? ''} in ${data.teamName ?? ''}`}>
        Alerts go to {data.channelName ?? 'your channel'} in {data.teamName}
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={sendTest} disabled={busy !== null} className="btn-outline flex-1 bg-white px-2 py-1.5 text-xs">
          {busy === 'test' ? <Spinner className="size-3.5" /> : null}
          Send test
        </button>
        <button type="button" onClick={disconnect} disabled={busy !== null} className="btn-ghost px-2 py-1.5 text-xs">
          {busy === 'disconnect' ? <Spinner className="size-3.5" /> : null}
          Disconnect
        </button>
      </div>
    </div>
  );
}
