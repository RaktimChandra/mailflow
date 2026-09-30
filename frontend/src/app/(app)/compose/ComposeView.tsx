'use client';

import { ArrowLeft, Clock, Send } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { mutate } from 'swr';
import { MobileMenuButton } from '@/components/AppShell';
import { RecipientField } from '@/components/compose/RecipientField';
import { RichTextEditor } from '@/components/compose/RichTextEditor';
import { SendLaterPopover } from '@/components/compose/SendLaterPopover';
import { Spinner } from '@/components/ui/Spinner';
import { post, type ApiError } from '@/lib/api';
import { pillTime, plural } from '@/lib/format';
import { useSenders } from '@/lib/hooks';
import type { ScheduleResult } from '@/lib/types';

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2)}`);

function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 border-b border-line py-3 sm:flex-row sm:items-start sm:gap-4">
      <label htmlFor={htmlFor} className="w-20 shrink-0 pt-2 text-sm text-muted">
        {label}
      </label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function ComposeView() {
  const router = useRouter();
  const senders = useSenders();
  const [senderId, setSenderId] = useState<number | null>(null);
  const [recipients, setRecipients] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [html, setHtml] = useState('');
  const [text, setText] = useState('');
  const [delaySec, setDelaySec] = useState('2');
  const [hourlyLimit, setHourlyLimit] = useState('');
  const [laterOpen, setLaterOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per compose session: a retried or double-clicked submit is replayed, never duplicated.
  const idempotencyKey = useRef(newKey());

  const sender = senders.data?.items.find((s) => s.id === senderId) ?? senders.data?.items[0];
  useEffect(() => {
    if (senderId === null && senders.data?.items[0]) setSenderId(senders.data.items[0].id);
  }, [senders.data, senderId]);

  const dirty = recipients.length > 0 || subject.trim() !== '' || text !== '';
  useEffect(() => {
    if (!dirty || busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);

  const estimate = useMemo(() => {
    if (!sender || recipients.length === 0) return null;
    const perHour = Math.min(Number(hourlyLimit) || Infinity, sender.hourlyLimit);
    const gapMs = Math.max(Number(delaySec) * 1000 || 0, sender.minDelayMs);
    const hours = Math.max(recipients.length / perHour, (recipients.length * gapMs) / 3_600_000);
    if (hours < 1 / 60) return 'Goes out within a minute.';
    if (hours < 1) return `Takes about ${Math.ceil(hours * 60)} minutes to send.`;
    return `Takes about ${Math.ceil(hours)} hours at up to ${perHour.toLocaleString()} per hour.`;
  }, [sender, recipients.length, hourlyLimit, delaySec]);

  const validate = (): string | null => {
    if (!sender) return 'No sending mailbox is available yet.';
    if (recipients.length === 0) return 'Add at least one recipient, or upload a list.';
    if (!subject.trim()) return 'Add a subject.';
    if (!text) return 'Write a message.';
    const d = Number(delaySec);
    if (!Number.isFinite(d) || d < 0 || d > 3600) return 'Delay must be between 0 and 3600 seconds.';
    if (hourlyLimit && (!Number.isInteger(Number(hourlyLimit)) || Number(hourlyLimit) < 1)) return 'Hourly limit must be a whole number above 0.';
    return null;
  };

  const schedule = async (startAt: Date | null) => {
    const problem = validate();
    if (problem) {
      setError(problem);
      setLaterOpen(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await post<ScheduleResult>(
        '/campaigns',
        {
          senderId: sender!.id,
          subject: subject.trim(),
          bodyHtml: html,
          recipients,
          startAt: startAt?.toISOString() ?? null,
          delayMs: Math.round(Number(delaySec) * 1000),
          hourlyLimit: hourlyLimit ? Number(hourlyLimit) : null,
        },
        { 'Idempotency-Key': idempotencyKey.current },
      );
      const first = result.firstSendAt ? pillTime(result.firstSendAt) : 'soon';
      toast.success(`Scheduled ${plural(result.scheduled, 'email')}. First send ${first.charAt(0).toLowerCase()}${first.slice(1)}.`, {
        description: result.invalidCount ? `${plural(result.invalidCount, 'invalid address', 'invalid addresses')} skipped.` : undefined,
      });
      idempotencyKey.current = newKey();
      void mutate('/emails/counts');
      router.push('/scheduled');
    } catch (err) {
      setError((err as ApiError).message);
      setBusy(false);
      setLaterOpen(false);
    }
  };

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-white/95 px-3 py-3 backdrop-blur md:px-5">
        <MobileMenuButton />
        <Link href="/scheduled" className="icon-btn" aria-label="Back to scheduled">
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="flex-1 text-base font-semibold">Compose New Email</h1>
        <div className="relative flex items-center gap-2">
          <button type="button" onClick={() => schedule(null)} disabled={busy} className="btn-ghost hidden sm:inline-flex" title="Start sending now">
            <Send className="size-4" aria-hidden="true" />
            Send now
          </button>
          <button type="button" onClick={() => setLaterOpen((v) => !v)} disabled={busy} aria-expanded={laterOpen} className="btn-outline">
            {busy ? <Spinner /> : <Clock className="size-4" aria-hidden="true" />}
            Send Later
          </button>
          <SendLaterPopover open={laterOpen} busy={busy} onClose={() => setLaterOpen(false)} onConfirm={(at) => schedule(at)} />
        </div>
      </header>

      <div className="mx-auto max-w-4xl px-5 py-4">
        {senders.error ? <p className="mb-3 rounded-lg bg-failed-soft px-3 py-2 text-sm text-failed">{senders.error.message}</p> : null}

        <Row label="From" htmlFor="from">
          {senders.isLoading ? (
            <div className="h-9 w-72 animate-pulse rounded-lg bg-subtle" />
          ) : senders.data?.items.length ? (
            <div className="flex flex-wrap items-center gap-3">
              <select id="from" value={sender?.id ?? ''} onChange={(e) => setSenderId(Number(e.target.value))} className="field w-auto max-w-full pr-8">
                {senders.data.items.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.displayName} &lt;{s.email}&gt;
                  </option>
                ))}
              </select>
              {sender ? <span className="text-xs text-muted">Mailbox limit {sender.hourlyLimit.toLocaleString()} per hour</span> : null}
            </div>
          ) : (
            <p className="pt-2 text-sm text-failed">No sending mailbox is configured on the server.</p>
          )}
        </Row>

        <Row label="To">
          <RecipientField value={recipients} onChange={setRecipients} />
        </Row>

        <Row label="Subject" htmlFor="subject">
          <input id="subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={998} placeholder="Subject" className="w-full bg-transparent py-2 text-sm outline-none placeholder:text-faint" />
        </Row>

        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-line py-3">
          <label className="flex items-center gap-3 text-sm text-muted">
            Delay between 2 emails
            <span className="flex items-center gap-1.5">
              <input type="number" min={0} max={3600} step={1} inputMode="numeric" value={delaySec} onChange={(e) => setDelaySec(e.target.value)} className="field w-20 text-center" />
              <span className="text-xs">sec</span>
            </span>
          </label>
          <label className="flex items-center gap-3 text-sm text-muted">
            Hourly Limit
            <input
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              value={hourlyLimit}
              onChange={(e) => setHourlyLimit(e.target.value)}
              placeholder={sender ? String(sender.hourlyLimit) : '200'}
              className="field w-24 text-center"
            />
          </label>
          {estimate ? <p className="text-xs text-muted sm:ml-auto">{estimate}</p> : null}
        </div>

        <div className="py-4">
          <RichTextEditor
            onChange={(h, t) => {
              setHtml(h);
              setText(t);
            }}
          />
        </div>

        {error ? (
          <p role="alert" className="rounded-lg bg-failed-soft px-4 py-3 text-sm text-failed">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
