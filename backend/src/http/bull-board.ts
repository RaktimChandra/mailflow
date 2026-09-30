import { timingSafeEqual } from 'node:crypto';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { emailQueue, notificationQueue } from '../queue/queues.js';

export const BULL_BOARD_PATH = '/admin/queues';

export function createBullBoardRouter() {
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath(BULL_BOARD_PATH);
  createBullBoard({
    queues: [new BullMQAdapter(emailQueue), new BullMQAdapter(notificationQueue)],
    serverAdapter,
    options: { uiConfig: { boardTitle: 'MailFlow queues' } },
  });
  return serverAdapter.getRouter();
}

const expected = Buffer.from(`${env.BULL_BOARD_USERNAME}:${env.BULL_BOARD_PASSWORD}`);

/** HTTP Basic auth; the board can retry, delete and promote jobs, so it is never public. */
export function bullBoardAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.get('authorization') ?? '';
  const supplied = header.startsWith('Basic ') ? Buffer.from(header.slice(6), 'base64') : Buffer.alloc(0);
  if (supplied.length === expected.length && timingSafeEqual(supplied, expected)) {
    next();
    return;
  }
  res.set('WWW-Authenticate', 'Basic realm="MailFlow queues", charset="UTF-8"').status(401).send('Authentication required');
}
