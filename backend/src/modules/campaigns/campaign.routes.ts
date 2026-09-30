import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { badRequest } from '../../lib/errors.js';
import { currentUser, requireAuth } from '../auth/require-auth.js';
import { listActiveSenders } from '../senders/sender.repository.js';
import { scheduleCampaign } from './campaign.service.js';

export const campaignRouter = Router();

const idempotencyKey = (raw: unknown): string | null => {
  if (raw === undefined) return null;
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(raw)) {
    throw badRequest('Idempotency-Key must be 8-100 characters of letters, digits, "-" or "_".');
  }
  return raw;
};

const campaignSchema = z.object({
  senderId: z.coerce.number().int().positive(),
  subject: z.string().trim().min(1, 'Add a subject').max(998),
  bodyHtml: z.string().min(1, 'Write a message').max(500_000),
  recipients: z.array(z.string().max(320)).min(1, 'Add at least one recipient').max(env.MAX_RECIPIENTS_PER_CAMPAIGN * 2),
  startAt: z.iso.datetime({ offset: true }).nullish(),
  delayMs: z.coerce.number().int().min(0).max(3_600_000).default(0),
  hourlyLimit: z.coerce.number().int().min(1).max(100_000).nullish(),
});

/** Bulk scheduling: one message to many recipients (what the composer sends). */
campaignRouter.post('/campaigns', requireAuth, async (req, res) => {
  const body = campaignSchema.parse(req.body);
  const result = await scheduleCampaign({
    userId: currentUser(req).id,
    senderId: body.senderId,
    subject: body.subject,
    bodyHtml: body.bodyHtml,
    recipients: body.recipients,
    startAt: body.startAt ? new Date(body.startAt) : null,
    delayMs: body.delayMs,
    hourlyLimit: body.hourlyLimit ?? null,
    idempotencyKey: idempotencyKey(req.get('Idempotency-Key')),
  });
  res.status(result.replayed ? 200 : 201).json(result);
});

const singleSchema = z.object({
  to: z.email(),
  subject: z.string().trim().min(1).max(998),
  body: z.string().min(1).max(500_000),
  sendAt: z.iso.datetime({ offset: true }).nullish(),
  senderId: z.coerce.number().int().positive().optional(),
});

/** Single email API, convenient for Postman and service-to-service calls. */
campaignRouter.post('/emails', requireAuth, async (req, res) => {
  const body = singleSchema.parse(req.body);
  const senderId = body.senderId ?? (await listActiveSenders())[0]?.id;
  if (!senderId) throw badRequest('No sending mailbox is configured.');
  const looksLikeHtml = /<[a-z][\s\S]*>/i.test(body.body);
  const result = await scheduleCampaign({
    userId: currentUser(req).id,
    senderId,
    subject: body.subject,
    bodyHtml: looksLikeHtml ? body.body : `<p>${body.body.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!).replace(/\n/g, '<br>')}</p>`,
    recipients: [body.to],
    startAt: body.sendAt ? new Date(body.sendAt) : null,
    delayMs: 0,
    hourlyLimit: null,
    idempotencyKey: idempotencyKey(req.get('Idempotency-Key')),
  });
  res.status(result.replayed ? 200 : 201).json(result);
});
