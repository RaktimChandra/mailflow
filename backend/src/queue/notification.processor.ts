import type { Job } from 'bullmq';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { pendingCountForSender } from '../modules/emails/email.repository.js';
import { postToWebhook, SlackRevokedError } from '../modules/slack/slack.client.js';
import { rateLimitMessage } from '../modules/slack/slack.messages.js';
import { deleteSlackConnection, getSlackConnection } from '../modules/slack/slack.repository.js';
import type { RateLimitNotification } from './queues.js';

/**
 * The connection is looked up when the alert is delivered, not when it is
 * queued. Connecting or disconnecting Slack therefore takes effect on the very
 * next alert with no restart, and users without Slack are skipped cleanly.
 */
export async function processNotificationJob(job: Job<RateLimitNotification>): Promise<{ delivered: boolean; reason?: string }> {
  const n = job.data;
  const connection = await getSlackConnection(n.userId);
  if (!connection) {
    logger.info({ userId: n.userId, scope: n.scope }, 'limit reached; Slack not connected, alert skipped');
    return { delivered: false, reason: 'slack-not-connected' };
  }

  const pending = await pendingCountForSender(n.userId, n.senderId);
  try {
    await postToWebhook(connection.webhookUrl, rateLimitMessage(n, pending, env.PUBLIC_APP_URL));
  } catch (err) {
    if (err instanceof SlackRevokedError) {
      await deleteSlackConnection(n.userId);
      logger.warn({ userId: n.userId, reason: err.message }, 'Slack connection revoked; removed it');
      return { delivered: false, reason: 'slack-revoked' };
    }
    throw err; // transient: BullMQ retries with backoff
  }

  logger.info({ userId: n.userId, scope: n.scope, team: connection.teamName }, 'Slack limit alert delivered');
  return { delivered: true };
}
