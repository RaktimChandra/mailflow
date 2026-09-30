import { z } from 'zod';

/**
 * Every runtime knob lives here and is validated once at boot.
 * A misconfigured deploy should fail loudly on startup, not at 3 AM
 * when the first rate-limited job hits a missing variable.
 */

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const senderSchema = z.object({
  email: z.email(),
  name: z.string().min(1).max(200),
  host: z.string().min(1),
  port: z.coerce.number().int().positive(),
  secure: z.boolean().default(false),
  user: z.string().min(1),
  pass: z.string().min(1),
  hourlyLimit: z.number().int().positive().optional(),
});

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),

  /** Public origin the browser sees (frontend + API share it). */
  PUBLIC_APP_URL: z.url().default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1).default('mysql://mailflow:mailflow@127.0.0.1:3306/mailflow'),
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
  ELASTICSEARCH_URL: z.string().default('http://127.0.0.1:9200'),
  ELASTICSEARCH_API_KEY: z.string().optional(),
  ELASTICSEARCH_INDEX: z.string().default('mailflow-emails'),

  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'ENCRYPTION_KEY must be 32 bytes, base64-encoded'),

  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  SLACK_CLIENT_ID: z.string().default(''),
  SLACK_CLIENT_SECRET: z.string().default(''),

  SMTP_SENDERS: z
    .string()
    .default('[]')
    .transform((raw, ctx) => {
      try {
        return z.array(senderSchema).parse(JSON.parse(raw.trim() || '[]'));
      } catch (err) {
        ctx.addIssue({ code: 'custom', message: `SMTP_SENDERS is not a valid sender list: ${(err as Error).message}` });
        return z.NEVER;
      }
    }),
  ETHEREAL_AUTO_PROVISION_COUNT: z.coerce.number().int().min(0).max(5).default(2),

  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  MIN_DELAY_BETWEEN_SENDS_MS: z.coerce.number().int().min(0).default(2000),
  MAX_EMAILS_PER_HOUR_PER_SENDER: z.coerce.number().int().min(1).default(200),
  MAX_EMAILS_PER_HOUR_GLOBAL: z.coerce.number().int().min(0).default(0),
  /** Length of a rate-limit window. 1 hour in production; shorten only for demos. */
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(10_000).default(3_600_000),
  MAX_SEND_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  MAX_RECIPIENTS_PER_CAMPAIGN: z.coerce.number().int().min(1).default(10_000),

  BULL_BOARD_USERNAME: z.string().default('admin'),
  BULL_BOARD_PASSWORD: z.string().min(8).default('change-me-please'),

  RUN_MIGRATIONS_ON_BOOT: bool.default(true),
});

export type Env = z.infer<typeof schema>;
export type SenderConfig = z.infer<typeof senderSchema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`);
    // Logger depends on env, so this is the one place we write to stderr directly.
    process.stderr.write(`Invalid environment configuration:\n${lines.join('\n')}\n`);
    process.exit(1);
  }
  return parsed.data;
}

export const env = load();

export const isProduction = env.NODE_ENV === 'production';
export const secureCookies = env.PUBLIC_APP_URL.startsWith('https://');
export const googleAuthEnabled = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
export const slackEnabled = Boolean(env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET);
