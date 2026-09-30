import { env } from './config/env.js';
import { runMigrations } from './db/migrate.js';
import { createApp } from './http/app.js';
import { pool } from './infra/db.js';
import { elastic } from './infra/elastic.js';
import { redis } from './infra/redis.js';
import { logger } from './lib/logger.js';
import { installShutdown } from './lib/shutdown.js';
import { ensureSearchIndex } from './modules/emails/email.search.js';
import { bootstrapSenders } from './modules/senders/sender.service.js';
import { closeQueues } from './queue/queues.js';

async function main() {
  if (env.RUN_MIGRATIONS_ON_BOOT) await runMigrations();
  await bootstrapSenders();
  await ensureSearchIndex();

  const server = createApp().listen(env.PORT, () => logger.info({ port: env.PORT, url: env.PUBLIC_APP_URL }, 'API listening'));

  installShutdown([
    { name: 'http', run: () => new Promise<void>((resolve) => server.close(() => resolve())) },
    { name: 'queues', run: closeQueues },
    { name: 'redis', run: () => redis.quit() },
    { name: 'elasticsearch', run: () => elastic.close() },
    { name: 'mysql', run: () => pool.end() },
  ]);
}

main().catch((err) => {
  logger.fatal({ err }, 'API failed to start');
  process.exit(1);
});
