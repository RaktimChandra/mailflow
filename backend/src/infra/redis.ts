import { Redis, type RedisOptions } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

/**
 * BullMQ requires maxRetriesPerRequest: null on the connections it blocks on.
 * Each role gets a dedicated connection: workers issue blocking commands that
 * would otherwise stall every other caller sharing the socket.
 */
const base: RedisOptions = { maxRetriesPerRequest: null, enableReadyCheck: true };

export function createRedis(name: string): Redis {
  const client = new Redis(env.REDIS_URL, { ...base, connectionName: `mailflow:${name}` });
  client.on('error', (err) => logger.warn({ err: err.message, connection: name }, 'redis connection error'));
  return client;
}

/** General-purpose connection for the rate ledger, dedupe keys and health checks. */
export const redis = createRedis('app');

export async function pingRedis(): Promise<boolean> {
  try {
    return (await redis.ping()) === 'PONG';
  } catch {
    return false;
  }
}
