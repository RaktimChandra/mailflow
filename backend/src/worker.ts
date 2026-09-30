import { env } from './config/env.js';
import { runMigrations } from './db/migrate.js';
import { pool } from './infra/db.js';
import { elastic } from './infra/elastic.js';
import { redis } from './infra/redis.js';
import { logger } from './lib/logger.js';
import { installShutdown } from './lib/shutdown.js';
import { ensureSearchIndex } from './modules/emails/email.search.js';
import { closeTransports } from './modules/senders/sender.service.js';
import { closeQueues } from './queue/queues.js';
import { reconcileQueue } from './queue/reconciler.js';
import { startWorkers } from './queue/workers.js';

async function main() {
  if (env.RUN_MIGRATIONS_ON_BOOT) await runMigrations();
  await ensureSearchIndex();

  const workers = startWorkers();
  // Runs after the workers start so recovered jobs flow immediately.
  await reconcileQueue();

  installShutdown([
    // close() stops fetching new jobs and waits for in-flight sends to finish,
    // so a deploy never cuts an SMTP conversation in half.
    { name: 'workers', run: () => Promise.all(workers.map((w) => w.close())) },
    { name: 'queues', run: closeQueues },
    { name: 'smtp', run: closeTransports },
    { name: 'redis', run: () => redis.quit() },
    { name: 'elasticsearch', run: () => elastic.close() },
    { name: 'mysql', run: () => pool.end() },
  ]);
}

main().catch((err) => {
  logger.fatal({ err }, 'worker failed to start');
  process.exit(1);
});
