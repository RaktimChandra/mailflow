import { redis } from '../infra/redis.js';
import { logger } from '../lib/logger.js';
import { listPendingAfter } from '../modules/emails/email.repository.js';
import { emailJobId, emailQueue, enqueueEmails } from './queues.js';

const LOCK_KEY = 'mf:lock:reconcile';

/**
 * MySQL is the source of truth; the Redis queue is a derived index of "what to
 * run when". On boot we walk every pending email and make sure a live job
 * exists for it. This repairs every way the two can drift:
 *   - Redis lost data (no AOF, a flushed instance, a new Redis host)
 *   - a crash between the MySQL commit and the enqueue
 *   - a job that exhausted its retries while its row is still pending
 * Jobs that already exist are left untouched, so a normal restart re-sends
 * nothing and resumes every delayed job at its original time.
 */
export async function reconcileQueue(): Promise<{ checked: number; requeued: number } | null> {
  const token = `${process.pid}-${Date.now()}`;
  if ((await redis.set(LOCK_KEY, token, 'PX', 10 * 60_000, 'NX')) !== 'OK') {
    logger.info('reconciliation already running on another worker, skipping');
    return null;
  }

  let checked = 0;
  let requeued = 0;
  try {
    let afterId = 0;
    for (;;) {
      const batch = await listPendingAfter(afterId, 500);
      if (batch.length === 0) break;
      afterId = batch[batch.length - 1]!.id;
      checked += batch.length;

      const toEnqueue: { emailId: number; runAt: number }[] = [];
      await Promise.all(
        batch.map(async (email) => {
          const job = await emailQueue.getJob(emailJobId(email.id));
          if (job) {
            const state = await job.getState();
            if (state !== 'completed' && state !== 'failed') return;
            // Finished job, pending row: the job must be replaced for the id to be reusable.
            await job.remove().catch(() => undefined);
          }
          toEnqueue.push({ emailId: email.id, runAt: email.nextAttemptAt.getTime() });
        }),
      );
      if (toEnqueue.length > 0) {
        await enqueueEmails(toEnqueue);
        requeued += toEnqueue.length;
      }
    }
    logger.info({ checked, requeued }, 'queue reconciliation finished');
    return { checked, requeued };
  } finally {
    // Release only our own lock.
    await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0", 1, LOCK_KEY, token);
  }
}
