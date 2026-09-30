import { DelayedError, type Job } from 'bullmq';
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { redis } from '../infra/redis.js';
import { background, sleep } from '../lib/async.js';
import { logger } from '../lib/logger.js';
import {
  claimForSend,
  loadSendableEmail,
  markFailed,
  markRetry,
  markSent,
  markWaiting,
  predecessorState,
  type SendableEmail,
} from '../modules/emails/email.repository.js';
import { indexEmails } from '../modules/emails/email.search.js';
import { findSenderById, type Sender } from '../modules/senders/sender.repository.js';
import { effectiveHourlyLimit, getTransport } from '../modules/senders/sender.service.js';
import { notifyLimitReached } from './limit-notifier.js';
import type { EmailJobData } from './queues.js';
import { RateLedger, type LedgerScope, type ScopeKind } from './rate-ledger.js';

/**
 * A slot this close is waited out in-process instead of round-tripping through
 * the delayed set. Sends never start before their slot, only (slightly) after.
 */
const SEND_NOW_TOLERANCE_MS = 50;
/** Send-claim lease. Longer than the SMTP socket timeout, so a live send never loses it. */
const LEASE_MS = 120_000;
const RECEIPT_TTL_S = 7 * 24 * 3600;

export const ledger = new RateLedger(redis, env.RATE_LIMIT_WINDOW_MS);

const receiptKey = (emailId: number) => `mf:receipt:${emailId}`;
const turnKey = (campaignId: number) => `mf:turn:{campaign:${campaignId}}`;
/** Longest an email waits for the one before it to reserve first. */
const TURN_WAIT_MS = 1_500;

/**
 * Keeps campaign order when several workers pick up emails that are due at the
 * same moment. Slots are handed out in reservation order, so email n waits
 * (briefly, bounded) until email n-1 has reserved, unless n-1 is already
 * finished or is not due yet (e.g. it is backing off after an SMTP error).
 * The bound means a stuck predecessor can delay, but never block, the rest.
 */
async function awaitTurn(email: SendableEmail): Promise<void> {
  if (email.seq === 0) return;
  const deadline = Date.now() + TURN_WAIT_MS;
  let checkedPredecessor = false;
  while (Date.now() < deadline) {
    const reserved = Number((await redis.get(turnKey(email.campaignId))) ?? -1);
    if (reserved >= email.seq - 1) return;
    if (!checkedPredecessor) {
      checkedPredecessor = true;
      const prev = await predecessorState(email.campaignId, email.seq);
      if (!prev || !prev.pending || prev.nextAttemptAt.getTime() > Date.now() + 1_000) return;
    }
    await sleep(20);
  }
}

const ADVANCE_TURN_LUA = "local c = tonumber(redis.call('GET', KEYS[1]) or '-1') if tonumber(ARGV[1]) > c then redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2]) end return 1";

async function advanceTurn(email: SendableEmail): Promise<void> {
  await redis.eval(ADVANCE_TURN_LUA, 1, turnKey(email.campaignId), email.seq, 7 * 24 * 3600 * 1000);
}

export type EmailJobOutcome =
  | { outcome: 'sent'; messageId: string }
  | { outcome: 'recovered' }
  | { outcome: 'already-final'; status: string }
  | { outcome: 'failed'; error: string }
  | { outcome: 'missing' };

function scopesFor(email: SendableEmail, sender: Sender): LedgerScope[] {
  const scopes: LedgerScope[] = [
    { kind: 'sender', id: String(sender.id), limit: effectiveHourlyLimit(sender), gapMs: env.MIN_DELAY_BETWEEN_SENDS_MS },
    { kind: 'campaign', id: String(email.campaignId), limit: email.campaignHourlyLimit ?? 0, gapMs: email.campaignDelayMs },
  ];
  if (env.MAX_EMAILS_PER_HOUR_GLOBAL > 0) {
    scopes.push({ kind: 'global', id: 'all', limit: env.MAX_EMAILS_PER_HOUR_GLOBAL, gapMs: 0 });
  }
  return scopes;
}

function queueAlert(email: SendableEmail, sender: Sender, kind: ScopeKind, scopeId: string, limit: number, windowIndex: number) {
  const resumesAt = (windowIndex + 1) * env.RATE_LIMIT_WINDOW_MS;
  background(
    notifyLimitReached(
      {
        kind: 'rate_limit_reached',
        userId: email.userId,
        scope: kind,
        limit,
        senderId: sender.id,
        senderEmail: sender.email,
        campaignId: email.campaignId,
        subject: email.subject,
        resumesAt,
      },
      windowIndex,
      env.RATE_LIMIT_WINDOW_MS,
      scopeId,
    ),
    (err) => logger.error({ err, emailId: email.id }, 'failed to queue limit alert'),
  );
}

async function deferTo(job: Job<EmailJobData>, token: string | undefined, runAt: number, data: EmailJobData): Promise<never> {
  await job.updateData(data);
  await job.moveToDelayed(runAt, token);
  // Tells BullMQ the job was re-scheduled on purpose: no attempt is consumed.
  throw new DelayedError();
}

/** SMTP 5xx and auth/envelope problems will not fix themselves; 4xx and network errors might. */
function isPermanentSmtpError(err: unknown): boolean {
  const e = err as { responseCode?: number; code?: string };
  if (typeof e.responseCode === 'number') return e.responseCode >= 500;
  return e.code === 'EAUTH' || e.code === 'EENVELOPE' || e.code === 'EMESSAGE';
}

function retryDelayMs(attempt: number): number {
  const base = Math.min(30_000 * 2 ** (attempt - 1), 15 * 60_000);
  return base + Math.floor(Math.random() * 5_000);
}

/**
 * Lifecycle of one job:
 *   1. Load the email; if it is already final, finish (idempotent re-run).
 *   2. If an earlier run delivered it but crashed before updating MySQL,
 *      finalise from the Redis receipt instead of sending again.
 *   3. Reserve a slot in the rate ledger (or reuse the one reserved earlier).
 *      A future slot means: persist the new time, go back to sleep as a
 *      delayed job, and alert Slack if a limit was the reason.
 *   4. Claim the row with a lease, send via SMTP, write a receipt, mark sent.
 */
export async function processEmailJob(job: Job<EmailJobData>, token?: string): Promise<EmailJobOutcome> {
  const { emailId } = job.data;
  const email = await loadSendableEmail(emailId);
  if (!email) return { outcome: 'missing' };
  if (email.status === 'sent' || email.status === 'failed') return { outcome: 'already-final', status: email.status };

  const receipt = await redis.get(receiptKey(emailId));
  if (receipt) {
    const r = JSON.parse(receipt) as { messageId: string; previewUrl: string | null; sentAt: string };
    await markSent(emailId, { messageId: r.messageId, previewUrl: r.previewUrl, sentAt: new Date(r.sentAt) });
    void indexEmails([emailId]);
    logger.warn({ emailId }, 'recovered a delivered email from its receipt; not re-sending');
    return { outcome: 'recovered' };
  }

  const sender = await findSenderById(email.senderId);
  if (!sender || !sender.isActive) {
    await markFailed(emailId, 'Sending mailbox is no longer available');
    void indexEmails([emailId]);
    return { outcome: 'failed', error: 'sender unavailable' };
  }

  // ---- 3. rate ledger ------------------------------------------------------
  let reservation = job.data.reservation;
  // A reservation from a window that has already closed (worker was down) is
  // stale: sending on it now would count against the wrong window.
  if (reservation && reservation.windowIndex < ledger.windowOf(Date.now())) reservation = undefined;

  if (!reservation) {
    await awaitTurn(email);
    const scopes = scopesFor(email, sender);
    const r = await ledger.reserve(scopes);
    await advanceTurn(email);
    const nowWindow = ledger.windowOf(r.redisNow);

    for (const o of r.outcomes) {
      if (o.limitHit) queueAlert(email, sender, o.scope.kind, o.scope.id, o.scope.limit, nowWindow);
    }

    reservation = {
      slotAt: Date.now() + r.waitMs,
      windowIndex: r.windowIndex,
      saturates: r.outcomes.filter((o) => o.saturates).map((o) => `${o.scope.kind}:${o.scope.id}:${o.scope.limit}`),
    };

    if (r.waitMs > SEND_NOW_TOLERANCE_MS) {
      const throttled = r.outcomes.some((o) => o.limitHit) || r.windowIndex > nowWindow;
      await markWaiting(emailId, new Date(reservation.slotAt), throttled ? 'throttled' : 'scheduled');
      if (throttled) void indexEmails([emailId]);
      return deferTo(job, token, reservation.slotAt, { emailId, reservation });
    }
  } else if (reservation.slotAt - Date.now() > SEND_NOW_TOLERANCE_MS) {
    // Woken early (clock drift between hosts): sleep until the reserved slot.
    return deferTo(job, token, reservation.slotAt, { emailId, reservation });
  }
  const early = reservation.slotAt - Date.now();
  if (early > 0) await sleep(early);

  // ---- 4. claim + send -----------------------------------------------------
  if (!(await claimForSend(emailId, LEASE_MS))) {
    const fresh = await loadSendableEmail(emailId);
    if (!fresh || fresh.status === 'sent' || fresh.status === 'failed') {
      return { outcome: 'already-final', status: fresh?.status ?? 'missing' };
    }
    // Someone else holds a live lease. Check back after it would have expired.
    return deferTo(job, token, Date.now() + LEASE_MS, { emailId });
  }

  const attempt = email.attempts + 1;
  const domain = sender.email.split('@')[1] ?? 'mailflow.local';
  const messageId = `<mf-${emailId}.${email.campaignId}@${domain}>`;

  try {
    const info = await getTransport(sender).sendMail({
      from: { name: sender.displayName, address: sender.email },
      to: email.recipient,
      subject: email.subject,
      html: email.bodyHtml,
      text: email.bodyText,
      // Deterministic Message-ID: if a crash ever forces a resend, receiving
      // servers and clients can recognise it as the same message.
      messageId,
      headers: {
        'X-MailFlow-Email-Id': String(emailId),
        'List-Unsubscribe': `<mailto:${sender.email}?subject=unsubscribe>`,
      },
    });

    const previewUrl = nodemailer.getTestMessageUrl(info) || null;
    const sentAt = new Date();
    // Receipt first (sub-millisecond), then MySQL. Narrows the crash window in
    // which a delivered email could be sent again to almost nothing.
    await redis.set(receiptKey(emailId), JSON.stringify({ messageId, previewUrl, sentAt: sentAt.toISOString() }), 'EX', RECEIPT_TTL_S);
    await markSent(emailId, { messageId, previewUrl, sentAt });
    await redis.del(receiptKey(emailId));
    void indexEmails([emailId]);

    // This email used the last place in its window: the limit is now reached.
    for (const tag of reservation.saturates) {
      const [kind, scopeId, limit] = tag.split(':') as [ScopeKind, string, string];
      queueAlert(email, sender, kind, scopeId, Number(limit), reservation.windowIndex);
    }

    logger.info({ emailId, to: email.recipient, sender: sender.email, attempt }, 'email sent');
    return { outcome: 'sent', messageId };
  } catch (err) {
    const message = (err as Error).message ?? String(err);
    const permanent = isPermanentSmtpError(err);

    if (permanent || attempt >= env.MAX_SEND_ATTEMPTS) {
      await markFailed(emailId, message);
      void indexEmails([emailId]);
      logger.error({ emailId, attempt, permanent, err: message }, 'email failed permanently');
      return { outcome: 'failed', error: message };
    }

    const retryAt = Date.now() + retryDelayMs(attempt);
    await markRetry(emailId, new Date(retryAt), message);
    logger.warn({ emailId, attempt, retryAt: new Date(retryAt).toISOString(), err: message }, 'send failed, will retry');
    // Fresh reservation on retry: the retry is a new send as far as limits go.
    return deferTo(job, token, retryAt, { emailId });
  }
}
