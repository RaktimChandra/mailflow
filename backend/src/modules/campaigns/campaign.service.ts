import { env } from '../../config/env.js';
import { transaction } from '../../infra/db.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { enqueueEmails } from '../../queue/queues.js';
import {
  campaignTimeRange,
  findCampaignByIdempotencyKey,
  insertCampaign,
  listPendingOfCampaign,
} from '../emails/email.repository.js';
import { indexEmails } from '../emails/email.search.js';
import { findSenderById } from '../senders/sender.repository.js';
import { cleanSubject, htmlToText, sanitizeEmailHtml } from './content.js';
import { normalizeRecipients } from './recipients.js';
import { planSendTimes } from './schedule-planner.js';

export interface ScheduleCampaignInput {
  userId: number;
  senderId: number;
  subject: string;
  bodyHtml: string;
  recipients: string[];
  startAt: Date | null;
  delayMs: number;
  hourlyLimit: number | null;
  idempotencyKey: string | null;
}

export interface ScheduleCampaignResult {
  campaignId: number;
  scheduled: number;
  duplicatesRemoved: number;
  invalid: string[];
  invalidCount: number;
  firstSendAt: string | null;
  lastPlannedSendAt: string | null;
  replayed: boolean;
}

const MAX_LEAD_TIME_MS = 365 * 24 * 3600 * 1000;

async function replay(userId: number, campaignId: number, recipientCount: number): Promise<ScheduleCampaignResult> {
  // A replayed request also re-enqueues anything still pending. Job ids are
  // deterministic, so this is a no-op when the first request fully succeeded
  // and a repair when it crashed between the DB commit and the enqueue.
  const pending = await listPendingOfCampaign(userId, campaignId);
  await enqueueEmails(pending.map((p) => ({ emailId: p.id, runAt: p.nextAttemptAt.getTime() })));
  const range = await campaignTimeRange(campaignId);
  return {
    campaignId,
    scheduled: recipientCount,
    duplicatesRemoved: 0,
    invalid: [],
    invalidCount: 0,
    firstSendAt: range?.first.toISOString() ?? null,
    lastPlannedSendAt: range?.last.toISOString() ?? null,
    replayed: true,
  };
}

export async function scheduleCampaign(input: ScheduleCampaignInput): Promise<ScheduleCampaignResult> {
  if (input.idempotencyKey) {
    const existing = await findCampaignByIdempotencyKey(input.userId, input.idempotencyKey);
    if (existing) return replay(input.userId, existing.id, existing.recipientCount);
  }

  const { valid, invalid, duplicates } = normalizeRecipients(input.recipients);
  if (valid.length === 0) throw badRequest('None of the recipients is a valid email address.', { invalid: invalid.slice(0, 20) });
  if (valid.length > env.MAX_RECIPIENTS_PER_CAMPAIGN) {
    throw badRequest(`A campaign can have at most ${env.MAX_RECIPIENTS_PER_CAMPAIGN} recipients.`);
  }

  const sender = await findSenderById(input.senderId);
  if (!sender || !sender.isActive) throw badRequest('Choose a sending mailbox that exists.');

  const bodyHtml = sanitizeEmailHtml(input.bodyHtml);
  const bodyText = htmlToText(bodyHtml);
  const subject = cleanSubject(input.subject);
  if (!subject) throw badRequest('Add a subject.');
  if (!bodyText) throw badRequest('Write a message before scheduling.');

  const now = Date.now();
  const startAt = Math.max(now, input.startAt?.getTime() ?? now);
  if (startAt - now > MAX_LEAD_TIME_MS) throw badRequest('Emails can be scheduled at most one year ahead.');

  const planned = planSendTimes({
    startAt,
    count: valid.length,
    delayMs: input.delayMs,
    hourlyLimit: input.hourlyLimit,
    windowMs: env.RATE_LIMIT_WINDOW_MS,
  });

  let created: { campaignId: number; emailIds: number[] };
  try {
    created = await transaction((conn) =>
      insertCampaign(conn, {
        userId: input.userId,
        senderId: sender.id,
        subject,
        bodyHtml,
        bodyText,
        startAt: new Date(startAt),
        delayMs: input.delayMs,
        hourlyLimit: input.hourlyLimit,
        idempotencyKey: input.idempotencyKey,
        recipients: valid.map((email, i) => ({ email, plannedAt: new Date(planned[i]!) })),
      }),
    );
  } catch (err) {
    // Two identical requests raced past the lookup above; the unique index
    // picked a winner. Answer this one exactly like a replay.
    if ((err as { code?: string }).code === 'ER_DUP_ENTRY' && input.idempotencyKey) {
      const existing = await findCampaignByIdempotencyKey(input.userId, input.idempotencyKey);
      if (existing) return replay(input.userId, existing.id, existing.recipientCount);
    }
    throw err;
  }

  // MySQL is committed at this point. If enqueueing fails, the rows are still
  // safe: the boot reconciler (or a client retry with the same key) re-enqueues them.
  try {
    await enqueueEmails(created.emailIds.map((emailId, i) => ({ emailId, runAt: planned[i]! })));
  } catch (err) {
    logger.error({ err, campaignId: created.campaignId }, 'campaign saved but enqueue failed');
    throw new HttpError(503, 'enqueue_failed', 'Emails were saved but could not be queued yet. Retry the request to finish scheduling.');
  }

  void indexEmails(created.emailIds);

  logger.info({ campaignId: created.campaignId, userId: input.userId, count: valid.length }, 'campaign scheduled');
  return {
    campaignId: created.campaignId,
    scheduled: valid.length,
    duplicatesRemoved: duplicates,
    invalid: invalid.slice(0, 20),
    invalidCount: invalid.length,
    firstSendAt: new Date(planned[0]!).toISOString(),
    lastPlannedSendAt: new Date(planned[planned.length - 1]!).toISOString(),
    replayed: false,
  };
}
