import { redis } from '../infra/redis.js';
import { logger } from '../lib/logger.js';
import { notificationQueue, type RateLimitNotification } from './queues.js';

/**
 * Emits at most one "limit reached" alert per (scope, window, user).
 * The SET NX guard is the dedupe authority; the deterministic job id is a
 * second line of defence if two workers race past the guard's TTL edge.
 */
export async function notifyLimitReached(n: RateLimitNotification, windowIndex: number, windowMs: number, scopeId: string): Promise<void> {
  const key = `mf:notified:${n.scope}:${scopeId}:${windowIndex}:${n.userId}`;
  const first = await redis.set(key, '1', 'PX', windowMs * 2, 'NX');
  if (first !== 'OK') return;
  await notificationQueue.add('rate-limit', n, { jobId: `rl-${n.scope}-${scopeId}-${windowIndex}-${n.userId}` });
  logger.info({ scope: n.scope, scopeId, userId: n.userId, limit: n.limit }, 'hourly limit reached, alert queued');
}
