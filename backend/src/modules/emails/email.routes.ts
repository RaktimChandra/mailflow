import { Router } from 'express';
import { z } from 'zod';
import { badRequest, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { currentUser, requireAuth } from '../auth/require-auth.js';
import {
  countByView,
  decodeCursor,
  getEmailDetail,
  listByIds,
  listEmails,
  searchEmailsSql,
  setStarred,
} from './email.repository.js';
import { searchEmails } from './email.search.js';

export const emailRouter = Router();
emailRouter.use(requireAuth);

const statusEnum = z.enum(['scheduled', 'throttled', 'sending', 'sent', 'failed']);

const listSchema = z.object({
  view: z.enum(['scheduled', 'sent']).default('scheduled'),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
  status: statusEnum.optional(),
  starred: z.enum(['true', 'false']).optional(),
});

emailRouter.get('/', async (req, res) => {
  const q = listSchema.parse(req.query);
  const cursor = decodeCursor(q.cursor);
  if (q.cursor && !cursor) throw badRequest('Invalid cursor.');
  res.json(
    await listEmails({
      userId: currentUser(req).id,
      view: q.view,
      limit: q.limit,
      cursor,
      status: q.status,
      starredOnly: q.starred === 'true',
    }),
  );
});

emailRouter.get('/counts', async (req, res) => {
  res.json(await countByView(currentUser(req).id));
});

const searchSchema = z.object({
  q: z.string().trim().min(1).max(200),
  view: z.enum(['scheduled', 'sent']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

emailRouter.get('/search', async (req, res) => {
  const { q, view, limit } = searchSchema.parse(req.query);
  const userId = currentUser(req).id;
  try {
    const hits = await searchEmails(userId, q, view, limit);
    const items = await listByIds(userId, hits.map((h) => h.id));
    const highlights = Object.fromEntries(hits.map((h) => [h.id, h.highlight]));
    res.json({ engine: 'elasticsearch', items, highlights });
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Elasticsearch search failed; using MySQL fallback');
    res.json({ engine: 'mysql', items: await searchEmailsSql(userId, q, view, limit), highlights: {} });
  }
});

const idParam = z.coerce.number().int().positive();

emailRouter.get('/:id', async (req, res) => {
  const email = await getEmailDetail(currentUser(req).id, idParam.parse(req.params.id));
  if (!email) throw notFound('Email not found.');
  res.json(email);
});

emailRouter.patch('/:id', async (req, res) => {
  const { starred } = z.object({ starred: z.boolean() }).parse(req.body);
  const ok = await setStarred(currentUser(req).id, idParam.parse(req.params.id), starred);
  if (!ok) throw notFound('Email not found.');
  res.json({ starred });
});
