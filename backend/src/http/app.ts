import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { pingDb } from '../infra/db.js';
import { pingElastic } from '../infra/elastic.js';
import { pingRedis } from '../infra/redis.js';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { authRouter } from '../modules/auth/auth.routes.js';
import { campaignRouter } from '../modules/campaigns/campaign.routes.js';
import { emailRouter } from '../modules/emails/email.routes.js';
import { senderRouter } from '../modules/senders/sender.routes.js';
import { slackRouter } from '../modules/slack/slack.routes.js';
import { BULL_BOARD_PATH, bullBoardAuth, createBullBoardRouter } from './bull-board.js';
import { openApiRouter } from './openapi.js';

const appOrigin = new URL(env.PUBLIC_APP_URL).origin;

/**
 * CSRF defence for cookie-authenticated writes, layered on SameSite=Lax:
 * a browser always sends Origin on cross-site POST/PATCH/DELETE, so any
 * foreign Origin is rejected. Non-browser clients (curl, Postman) send none.
 */
function sameOriginWrites(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin && origin !== appOrigin) {
    res.status(403).json({ error: { code: 'forbidden_origin', message: 'Cross-origin request blocked.' } });
    return;
  }
  next();
}

export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === '/api/health' || (req.url ?? '').startsWith(BULL_BOARD_PATH) },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    }),
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    const [db, redisOk, search] = await Promise.all([pingDb(), pingRedis(), pingElastic()]);
    const healthy = db && redisOk;
    res.status(healthy ? 200 : 503).json({
      status: healthy ? (search ? 'ok' : 'degraded') : 'down',
      checks: { mysql: db, redis: redisOk, elasticsearch: search },
    });
  });

  app.use(BULL_BOARD_PATH, bullBoardAuth, createBullBoardRouter());

  app.use('/api', sameOriginWrites);
  app.use('/api', openApiRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/senders', senderRouter);
  app.use('/api', campaignRouter);
  app.use('/api/emails', emailRouter);
  app.use('/api/integrations/slack', slackRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'No such endpoint.' } });
  });

  // Express 5 forwards rejected promises from async handlers here.
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'validation_failed',
          message: err.issues[0]?.message ?? 'Invalid request.',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    if ((err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body is too large.' } });
      return;
    }
    if ((err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON.' } });
      return;
    }
    req.log?.error({ err }, 'unhandled error');
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong on our side.' } });
  });

  return app;
}
