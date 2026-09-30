import { Client } from '@elastic/elasticsearch';
import { env } from '../config/env.js';

export const elastic = new Client({
  node: env.ELASTICSEARCH_URL,
  ...(env.ELASTICSEARCH_API_KEY ? { auth: { apiKey: env.ELASTICSEARCH_API_KEY } } : {}),
  requestTimeout: 5_000,
  maxRetries: 1,
});

export async function pingElastic(): Promise<boolean> {
  try {
    return await elastic.ping();
  } catch {
    return false;
  }
}
