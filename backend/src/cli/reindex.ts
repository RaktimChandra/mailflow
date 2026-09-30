import { pool } from '../infra/db.js';
import { elastic } from '../infra/elastic.js';
import { logger } from '../lib/logger.js';
import { listAllEmailIdsAfter } from '../modules/emails/email.repository.js';
import { ensureSearchIndex, writeDocuments } from '../modules/emails/email.search.js';

/** Rebuilds the search read model from MySQL. Safe to run at any time. */
async function main() {
  if (!(await ensureSearchIndex())) throw new Error('Elasticsearch is not reachable at ELASTICSEARCH_URL');
  let afterId = 0;
  let total = 0;
  for (;;) {
    const ids = await listAllEmailIdsAfter(afterId, 1000);
    if (ids.length === 0) break;
    await writeDocuments(ids);
    total += ids.length;
    afterId = ids[ids.length - 1]!;
    logger.info({ total }, 'reindex progress');
  }
  logger.info({ total }, 'reindex complete');
  await elastic.close();
  await pool.end();
}

main().catch((err) => {
  logger.fatal({ err }, 'reindex failed');
  process.exit(1);
});
