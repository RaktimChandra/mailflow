import { env } from '../../config/env.js';
import { elastic } from '../../infra/elastic.js';
import { chunk } from '../../lib/async.js';
import { logger } from '../../lib/logger.js';
import { listIdsUpdatedSince, loadIndexable, type EmailStatus, type EmailView } from './email.repository.js';

/**
 * Elasticsearch is a derived read model: MySQL stays the source of truth.
 * Index writes are best-effort and never block sending; `npm run es:reindex`
 * rebuilds the index from MySQL if the two ever drift.
 *
 * Writes go through a versioned physical index behind an alias so the mapping
 * can be changed later with a zero-downtime reindex + alias swap.
 */
const ALIAS = env.ELASTICSEARCH_INDEX;
const PHYSICAL = `${ALIAS}-v1`;

let indexReady = false;

export async function ensureSearchIndex({ quiet = false } = {}): Promise<boolean> {
  try {
    if (await elastic.indices.existsAlias({ name: ALIAS })) {
      indexReady = true;
      return true;
    }
    if (!(await elastic.indices.exists({ index: PHYSICAL }))) {
      await elastic.indices.create({
        index: PHYSICAL,
        settings: {
          number_of_shards: 1,
          number_of_replicas: 0,
          analysis: {
            analyzer: {
              // Splits addresses on @ . - _ + so "priya" matches priya.k@acme.io
              email_parts: { type: 'custom', tokenizer: 'email_tokenizer', filter: ['lowercase'] },
            },
            tokenizer: { email_tokenizer: { type: 'pattern', pattern: '[@._+\\-]+' } },
          },
        },
        mappings: {
          dynamic: 'strict',
          properties: {
            userId: { type: 'long' },
            campaignId: { type: 'long' },
            recipient: {
              type: 'text',
              analyzer: 'email_parts',
              fields: { keyword: { type: 'keyword' }, prefix: { type: 'search_as_you_type' } },
            },
            subject: { type: 'search_as_you_type' },
            body: { type: 'text' },
            status: { type: 'keyword' },
            senderEmail: { type: 'keyword' },
            scheduledAt: { type: 'date' },
            nextAttemptAt: { type: 'date' },
            sentAt: { type: 'date' },
            finishedAt: { type: 'date' },
          },
        },
      });
    }
    await elastic.indices.putAlias({ index: PHYSICAL, name: ALIAS });
    logger.info({ alias: ALIAS, index: PHYSICAL }, 'search index ready');
    indexReady = true;
    return true;
  } catch (err) {
    if (!quiet) logger.warn({ err: (err as Error).message }, 'search index not available; search falls back to MySQL');
    return false;
  }
}

/**
 * Circuit breaker for index writes. While Elasticsearch is unreachable we stop
 * trying for a short cool-down instead of paying a timeout on every send, and
 * log the outage once. When writes succeed again, everything that changed
 * during the outage is back-filled from MySQL automatically.
 */
const COOL_DOWN_MS = 30_000;
let pausedUntil = 0;
let outageSince: Date | null = null;

/** Upserts the current MySQL state of the given emails into the index. Never throws. */
export async function indexEmails(ids: readonly number[]): Promise<void> {
  if (ids.length === 0 || Date.now() < pausedUntil) return;
  try {
    if (!indexReady && !(await ensureSearchIndex({ quiet: true }))) throw new Error('search index unavailable');
    await writeDocuments(ids);
    if (outageSince) {
      const since = outageSince;
      outageSince = null;
      logger.info({ since: since.toISOString() }, 'search is reachable again; back-filling changes from the outage');
      void backfillSince(since);
    }
  } catch (err) {
    if (!outageSince) {
      outageSince = new Date(Date.now() - 1_000);
      logger.warn({ err: (err as Error).message }, 'search indexing paused; MySQL remains the source of truth');
    }
    pausedUntil = Date.now() + COOL_DOWN_MS;
  }
}

async function backfillSince(since: Date): Promise<void> {
  try {
    let afterId = 0;
    let total = 0;
    for (;;) {
      const ids = await listIdsUpdatedSince(since, afterId, 500);
      if (ids.length === 0) break;
      await writeDocuments(ids);
      total += ids.length;
      afterId = ids[ids.length - 1]!;
    }
    logger.info({ total }, 'search back-fill complete');
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'search back-fill interrupted; run npm run es:reindex to finish');
  }
}

export async function writeDocuments(ids: readonly number[]): Promise<void> {
  for (const part of chunk(ids, 500)) {
    const docs = await loadIndexable(part);
    if (docs.length === 0) continue;
    const operations = docs.flatMap(({ id, ...doc }) => [{ index: { _index: ALIAS, _id: String(id) } }, doc]);
    const res = await elastic.bulk({ operations, refresh: false });
    if (res.errors) {
      const firstError = res.items.find((i) => i.index?.error)?.index?.error;
      logger.warn({ reason: firstError?.reason }, 'some search documents failed to index');
    }
  }
}

export interface SearchHit {
  id: number;
  status: EmailStatus;
  highlight: { subject?: string; body?: string; recipient?: string };
}

export async function searchEmails(userId: number, q: string, view: EmailView | undefined, limit: number): Promise<SearchHit[]> {
  const filter: object[] = [{ term: { userId } }];
  if (view === 'scheduled') filter.push({ bool: { must_not: { exists: { field: 'finishedAt' } } } });
  if (view === 'sent') filter.push({ exists: { field: 'finishedAt' } });

  const res = await elastic.search<{ status: EmailStatus }>({
    index: ALIAS,
    size: limit,
    query: {
      bool: {
        filter,
        should: [
          // As-you-type on subject and address, exact-ish on body with typo tolerance.
          {
            multi_match: {
              query: q,
              type: 'bool_prefix',
              fields: ['subject^3', 'subject._2gram', 'subject._3gram', 'recipient.prefix^2', 'recipient.prefix._2gram'],
            },
          },
          { match: { recipient: { query: q, boost: 2 } } },
          { match: { body: { query: q, fuzziness: 'AUTO' } } },
          { term: { 'recipient.keyword': { value: q.toLowerCase(), boost: 5 } } },
        ],
        minimum_should_match: 1,
      },
    },
    highlight: {
      // Escape document text so only our <mark> tags are HTML in the fragment.
      encoder: 'html',
      pre_tags: ['<mark>'],
      post_tags: ['</mark>'],
      fields: { subject: {}, body: { fragment_size: 120, number_of_fragments: 1 }, recipient: {} },
    },
    _source: ['status'],
  });

  return res.hits.hits.map((h) => ({
    id: Number(h._id),
    status: h._source!.status,
    highlight: {
      ...(h.highlight?.subject?.[0] ? { subject: h.highlight.subject[0] } : {}),
      ...(h.highlight?.body?.[0] ? { body: h.highlight.body[0] } : {}),
      ...(h.highlight?.recipient?.[0] ? { recipient: h.highlight.recipient[0] } : {}),
    },
  }));
}
