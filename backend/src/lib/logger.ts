import { pino } from 'pino';
import { env, isProduction } from '../config/env.js';

const pretty = !isProduction && env.NODE_ENV !== 'test';

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'mailflow' },
  redact: {
    paths: ['req.headers.cookie', 'req.headers.authorization', '*.pass', '*.password', '*.accessToken', '*.webhookUrl'],
    censor: '[redacted]',
  },
  ...(pretty
    ? { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss.l', ignore: 'pid,hostname,service' } } }
    : {}),
});

export type Logger = typeof logger;
