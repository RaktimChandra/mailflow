import { Router } from 'express';
import { requireAuth } from '../auth/require-auth.js';
import { listActiveSenders } from './sender.repository.js';
import { effectiveHourlyLimit } from './sender.service.js';
import { env } from '../../config/env.js';

export const senderRouter = Router();

senderRouter.get('/', requireAuth, async (_req, res) => {
  const senders = await listActiveSenders();
  res.json({
    items: senders.map((s) => ({
      id: s.id,
      email: s.email,
      displayName: s.displayName,
      hourlyLimit: effectiveHourlyLimit(s),
      minDelayMs: env.MIN_DELAY_BETWEEN_SENDS_MS,
    })),
  });
});
