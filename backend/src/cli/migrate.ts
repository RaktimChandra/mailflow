import { runMigrations } from '../db/migrate.js';
import { logger } from '../lib/logger.js';

runMigrations()
  .then(() => {
    logger.info('migrations up to date');
    process.exit(0);
  })
  .catch((err) => {
    logger.fatal({ err }, 'migration failed');
    process.exit(1);
  });
