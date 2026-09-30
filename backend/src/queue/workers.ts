import { Worker } from 'bullmq';
import { env } from '../config/env.js';
import { createRedis } from '../infra/redis.js';
import { background } from '../lib/async.js';
import { logger } from '../lib/logger.js';
import { markFailed } from '../modules/emails/email.repository.js';
import { indexEmails } from '../modules/emails/email.search.js';
import { processEmailJob } from './email.processor.js';
import { processNotificationJob } from './notification.processor.js';
import { EMAIL_QUEUE, NOTIFICATION_QUEUE, QUEUE_PREFIX, type EmailJobData, type RateLimitNotification } from './queues.js';

export function startWorkers(): Worker[] {
  const emailWorker = new Worker<EmailJobData>(EMAIL_QUEUE, processEmailJob, {
    connection: createRedis('worker-email'),
    prefix: QUEUE_PREFIX,
    concurrency: env.WORKER_CONCURRENCY,
    // The lock is renewed while a job runs; if the process dies, the job is
    // declared stalled after this long and picked up by another worker.
    lockDuration: 60_000,
    stalledInterval: 30_000,
    maxStalledCount: 2,
  });

  emailWorker.on('failed', (job, err) => {
    if (!job) return;
    const exhausted = job.attemptsMade >= (job.opts.attempts ?? 1);
    logger.error({ jobId: job.id, attemptsMade: job.attemptsMade, exhausted, err: err.message }, 'email job errored');
    if (exhausted) {
      background(
        markFailed(job.data.emailId, `Processing failed: ${err.message}`).then(() => void indexEmails([job.data.emailId])),
        (e) => logger.error({ err: e }, 'could not record final job failure'),
      );
    }
  });
  emailWorker.on('error', (err) => logger.error({ err: err.message }, 'email worker error'));

  const notificationWorker = new Worker<RateLimitNotification>(NOTIFICATION_QUEUE, processNotificationJob, {
    connection: createRedis('worker-notify'),
    prefix: QUEUE_PREFIX,
    concurrency: 5,
  });
  notificationWorker.on('failed', (job, err) =>
    logger.warn({ jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message }, 'Slack alert attempt failed'),
  );
  notificationWorker.on('error', (err) => logger.error({ err: err.message }, 'notification worker error'));

  logger.info(
    {
      concurrency: env.WORKER_CONCURRENCY,
      minDelayMs: env.MIN_DELAY_BETWEEN_SENDS_MS,
      perSenderHourly: env.MAX_EMAILS_PER_HOUR_PER_SENDER,
      globalHourly: env.MAX_EMAILS_PER_HOUR_GLOBAL || 'off',
      windowMs: env.RATE_LIMIT_WINDOW_MS,
    },
    'workers started',
  );
  return [emailWorker, notificationWorker];
}
