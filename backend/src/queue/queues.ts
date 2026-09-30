import { Queue } from 'bullmq';
import { createRedis } from '../infra/redis.js';
import { chunk } from '../lib/async.js';

export const QUEUE_PREFIX = 'mailflow';
export const EMAIL_QUEUE = 'email-send';
export const NOTIFICATION_QUEUE = 'notifications';

export interface EmailJobData {
  emailId: number;
  /** Slot already reserved in the rate ledger (local clock, epoch ms). */
  reservation?: { slotAt: number; windowIndex: number; saturates: string[] } | undefined;
}

export interface RateLimitNotification {
  kind: 'rate_limit_reached';
  userId: number;
  scope: 'sender' | 'campaign' | 'global';
  limit: number;
  senderId: number;
  senderEmail: string;
  campaignId: number;
  subject: string;
  resumesAt: number;
}

const connection = createRedis('queue-producer');

/**
 * Job ids are derived from the email's primary key. BullMQ ignores an add
 * whose id already exists, which makes enqueueing idempotent: API retries,
 * the boot reconciler and duplicate clicks can never create a second job.
 */
export const emailJobId = (emailId: number) => `email-${emailId}`;

export const emailQueue = new Queue<EmailJobData>(EMAIL_QUEUE, {
  connection,
  prefix: QUEUE_PREFIX,
  defaultJobOptions: {
    // Unexpected processor errors (DB blip, Redis failover) retry with backoff.
    // SMTP failures are retried by the processor itself, see email.processor.ts.
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 24 * 3600, count: 20_000 },
    removeOnFail: { age: 7 * 24 * 3600 },
  },
});

export const notificationQueue = new Queue<RateLimitNotification>(NOTIFICATION_QUEUE, {
  connection,
  prefix: QUEUE_PREFIX,
  defaultJobOptions: {
    attempts: 6,
    backoff: { type: 'exponential', delay: 3_000 },
    removeOnComplete: { age: 24 * 3600 },
    removeOnFail: { age: 7 * 24 * 3600 },
  },
});

export async function enqueueEmails(items: readonly { emailId: number; runAt: number }[]): Promise<void> {
  const now = Date.now();
  for (const part of chunk(items, 500)) {
    await emailQueue.addBulk(
      part.map(({ emailId, runAt }) => ({
        name: 'send',
        data: { emailId },
        opts: { jobId: emailJobId(emailId), delay: Math.max(0, runAt - now) },
      })),
    );
  }
}

export async function closeQueues(): Promise<void> {
  await Promise.allSettled([emailQueue.close(), notificationQueue.close()]);
  connection.disconnect();
}
