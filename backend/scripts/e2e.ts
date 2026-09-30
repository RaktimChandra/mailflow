/**
 * End-to-end verification of the scheduler against real infrastructure.
 *
 * Boots the actual API and worker as child processes (the same entrypoints
 * that run in production), a local SMTP server that records every delivery,
 * and a stand-in Slack webhook. Then it drives the public HTTP API and checks
 * the guarantees the system claims:
 *
 *   rate limit per window, send order, no drops, Slack alert on limit,
 *   idempotent scheduling, restart durability (SIGKILL), recovery from Redis
 *   queue loss, permanent SMTP failures, list/count/search endpoints.
 *
 * Requires MySQL and Redis (docker compose up -d mysql redis).
 * Uses its own database tables and Redis logical DB 15, so it never touches dev data.
 *
 *   E2E_DATABASE_URL=mysql://root:root@127.0.0.1:3306/mailflow_e2e npm run test:e2e
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { Redis } from 'ioredis';
import mysql from 'mysql2/promise';
import { SMTPServer } from 'smtp-server';

const DB_URL = process.env.E2E_DATABASE_URL ?? 'mysql://mailflow:mailflow@127.0.0.1:3306/mailflow_e2e';
const REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://127.0.0.1:6379/15';
const API_PORT = 4100;
const SMTP_PORT = 2526;
const SLACK_PORT = 2527;
const WINDOW_MS = 12_000;
const LIMIT = 3;
const BASE = `http://127.0.0.1:${API_PORT}`;

const childEnv: NodeJS.ProcessEnv = {
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'warn',
  PORT: String(API_PORT),
  PUBLIC_APP_URL: BASE,
  DATABASE_URL: DB_URL,
  REDIS_URL,
  ELASTICSEARCH_URL: process.env.E2E_ELASTICSEARCH_URL ?? 'http://127.0.0.1:9',
  SESSION_SECRET: randomBytes(32).toString('hex'),
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  SMTP_SENDERS: JSON.stringify([
    { email: 'outreach@e2e.test', name: 'E2E Sender', host: '127.0.0.1', port: SMTP_PORT, secure: false, user: 'e2e', pass: 'e2e' },
  ]),
  WORKER_CONCURRENCY: '4',
  MIN_DELAY_BETWEEN_SENDS_MS: '300',
  MAX_EMAILS_PER_HOUR_PER_SENDER: String(LIMIT),
  RATE_LIMIT_WINDOW_MS: String(WINDOW_MS),
  MAX_SEND_ATTEMPTS: '3',
  BULL_BOARD_PASSWORD: 'e2e-password',
};

// ------------------------------------------------------------------ fixtures

/** `at` is when the SMTP transaction began (MAIL FROM), i.e. the send start. */
interface Delivery { to: string; messageId: string; at: number }
const deliveries: Delivery[] = [];
const slackPosts: { text: string; at: number }[] = [];

function startSmtp(): SMTPServer {
  const server = new SMTPServer({
    authOptional: true,
    allowInsecureAuth: true,
    disabledCommands: ['STARTTLS'],
    logger: false,
    onAuth: (_auth, _session, cb) => cb(null, { user: 'e2e' }),
    onMailFrom: (_address, session, cb) => {
      (session as unknown as { startedAt: number }).startedAt = Date.now();
      cb();
    },
    onRcptTo: (address, _session, cb) => {
      if (address.address.startsWith('bounce')) {
        const err = Object.assign(new Error('Mailbox does not exist'), { responseCode: 550 });
        return cb(err);
      }
      cb();
    },
    onData: (stream, session, cb) => {
      let raw = '';
      stream.on('data', (c: Buffer) => (raw += c.toString()));
      stream.on('end', () => {
        const messageId = /^Message-ID:\s*(.+)$/im.exec(raw)?.[1]?.trim() ?? '';
        const startedAt = (session as unknown as { startedAt?: number }).startedAt ?? Date.now();
        for (const rcpt of session.envelope.rcptTo) deliveries.push({ to: rcpt.address, messageId, at: startedAt });
        cb();
      });
    },
  });
  server.listen(SMTP_PORT, '127.0.0.1');
  return server;
}

function startSlackMock(): Server {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      try {
        slackPosts.push({ text: JSON.parse(body).text as string, at: Date.now() });
      } catch {
        /* ignore */
      }
      res.writeHead(200).end('ok');
    });
  });
  server.listen(SLACK_PORT, '127.0.0.1');
  return server;
}

const procs = new Set<ChildProcess>();
function launch(entry: 'server' | 'worker'): ChildProcess {
  const child = spawn(process.execPath, ['--import', 'tsx', `src/${entry}.ts`], { env: childEnv, stdio: ['ignore', 'inherit', 'inherit'] });
  procs.add(child);
  child.on('exit', () => procs.delete(child));
  return child;
}
async function stop(child: ChildProcess, signal: NodeJS.Signals): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise((r) => child.once('exit', r));
  child.kill(signal);
  await exited;
}

// ------------------------------------------------------------------ http helpers

let cookie = '';
async function api<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: T }> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie?.startsWith('mf_session=')) cookie = setCookie.split(';')[0]!;
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as T };
}

async function waitFor(what: string, check: () => Promise<boolean> | boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for: ${what}`);
}

// ------------------------------------------------------------------ report

const results: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

const recipientsOf = (tag: string, n: number) => Array.from({ length: n }, (_, i) => `${tag}${String(i + 1).padStart(2, '0')}@e2e.test`);
const deliveredTo = (addresses: string[]) => deliveries.filter((d) => addresses.includes(d.to));

// ------------------------------------------------------------------ main

async function main() {
  // Clean slate: our own tables and our own Redis DB.
  const db = await mysql.createConnection({ uri: DB_URL, multipleStatements: true });
  await db.query('SET FOREIGN_KEY_CHECKS = 0; DROP TABLE IF EXISTS emails, campaigns, slack_connections, senders, users, schema_migrations; SET FOREIGN_KEY_CHECKS = 1;');
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();

  const smtp = startSmtp();
  const slack = startSlackMock();
  let api1 = launch('server');
  let worker = launch('worker');

  try {
    await waitFor('API health', async () => (await fetch(`${BASE}/api/health`).catch(() => null))?.ok === true, 45_000);
    check('API boots, runs migrations and reports healthy', true);

    const reg = await api('POST', '/api/auth/register', { name: 'E2E User', email: 'e2e.user@e2e.test', password: 'correct horse battery' });
    check('register creates a session', reg.status === 201 && cookie.startsWith('mf_session='), `status ${reg.status}`);
    const me = await api('GET', '/api/auth/me');
    const userId = me.json.user.id as number;

    const senders = await api('GET', '/api/senders');
    const senderId = senders.json.items[0].id as number;
    check('sender loaded from SMTP_SENDERS', senders.json.items[0].email === 'outreach@e2e.test');

    // Connect "Slack": the real code path, pointed at the local stand-in webhook.
    process.env.ENCRYPTION_KEY = childEnv.ENCRYPTION_KEY;
    process.env.SESSION_SECRET = childEnv.SESSION_SECRET;
    process.env.DATABASE_URL = DB_URL;
    const { encryptSecret } = await import('../src/lib/crypto.js');
    await db.query(
      'INSERT INTO slack_connections (user_id, team_id, team_name, channel_id, channel_name, webhook_url_enc) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, 'T0E2E', 'E2E Workspace', 'C0E2E', '#alerts', encryptSecret(`http://127.0.0.1:${SLACK_PORT}/hook`)],
    );

    // ---------------------------------------------------------- A. rate limit, order, no drops, Slack
    const batchA = recipientsOf('a', 7);
    const a = await api('POST', '/api/campaigns', { senderId, subject: 'Rate limit check', bodyHtml: '<p>Hello from the rate limit test</p>', recipients: batchA, delayMs: 0 });
    check('campaign of 7 accepted', a.status === 201 && a.json.scheduled === 7, `status ${a.status}`);

    await waitFor('7 deliveries', () => deliveredTo(batchA).length >= 7, 4 * WINDOW_MS + 15_000);
    const got = deliveredTo(batchA);
    const perWindow = new Map<number, number>();
    for (const d of got) perWindow.set(Math.floor(d.at / WINDOW_MS), (perWindow.get(Math.floor(d.at / WINDOW_MS)) ?? 0) + 1);
    const maxPerWindow = Math.max(...perWindow.values());
    check(`never more than ${LIMIT} sends per window`, maxPerWindow <= LIMIT, `per window: ${[...perWindow.values()].join(', ')}`);
    check('every recipient received exactly one email', new Set(got.map((d) => d.to)).size === 7 && got.length === 7);
    check('delivery order matches submission order', got.map((d) => d.to).join() === batchA.join(), got.map((d) => d.to.slice(0, 3)).join(' '));
    const gaps = got.slice(1).map((d, i) => d.at - got[i]!.at);
    // Reserved slots are exactly 300 ms apart (asserted precisely in test/rate-ledger.test.ts).
    // Here we observe from outside, at the SMTP server, so process scheduling jitter is allowed for.
    const JITTER_MS = 100;
    check('minimum delay between sends respected', Math.min(...gaps) >= 300 - JITTER_MS, `min observed gap ${Math.min(...gaps)} ms; slots 300 ms apart, ${JITTER_MS} ms jitter allowed`);
    await waitFor('Slack alert', () => slackPosts.some((p) => /limit reached/i.test(p.text)), 10_000).catch(() => undefined);
    const alerts = slackPosts.filter((p) => /limit reached/i.test(p.text));
    check('Slack alert posted when the hourly limit was reached', alerts.length >= 1, alerts[0]?.text.slice(0, 70));
    check('Slack alerts are de-duplicated per window', alerts.length <= perWindow.size, `${alerts.length} alerts over ${perWindow.size} windows`);

    // ---------------------------------------------------------- B. idempotent scheduling
    const key = `e2e-${randomBytes(6).toString('hex')}`;
    const payloadB = { senderId, subject: 'Idempotency check', bodyHtml: '<p>Once only</p>', recipients: recipientsOf('b', 2), startAt: new Date(Date.now() + 3_600_000).toISOString() };
    const b1 = await api('POST', '/api/campaigns', payloadB, { 'Idempotency-Key': key });
    const b2 = await api('POST', '/api/campaigns', payloadB, { 'Idempotency-Key': key });
    const [bRows] = await db.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM emails WHERE campaign_id = ?', [b1.json.campaignId]);
    check('repeated request with same Idempotency-Key is replayed, not duplicated',
      b1.status === 201 && b2.status === 200 && b2.json.replayed === true && b1.json.campaignId === b2.json.campaignId && Number(bRows[0]!.n) === 2);

    // Let the rate window roll over so later tests are not throttled.
    await sleep(WINDOW_MS - (Date.now() % WINDOW_MS) + 200);

    // ---------------------------------------------------------- C. restart durability (hard kill)
    const batchC = recipientsOf('c', 2);
    const dueC = Date.now() + 5_000;
    await stop(worker, 'SIGKILL');
    const c = await api('POST', '/api/campaigns', { senderId, subject: 'Restart check', bodyHtml: '<p>Survives restarts</p>', recipients: batchC, startAt: new Date(dueC).toISOString(), delayMs: 500 });
    check('scheduling works while the worker is down', c.status === 201);
    await sleep(dueC - Date.now() + 2_000);
    check('nothing is sent while no worker runs', deliveredTo(batchC).length === 0);
    worker = launch('worker');
    await waitFor('restart deliveries', () => deliveredTo(batchC).length >= 2, 30_000);
    await sleep(2_000);
    check('after SIGKILL + restart, overdue emails send exactly once', deliveredTo(batchC).length === 2);

    await sleep(WINDOW_MS - (Date.now() % WINDOW_MS) + 200);

    // ---------------------------------------------------------- D. queue data lost in Redis
    const batchD = recipientsOf('d', 2);
    const dueD = Date.now() + 6_000;
    const d = await api('POST', '/api/campaigns', { senderId, subject: 'Recovery check', bodyHtml: '<p>Rebuilt from MySQL</p>', recipients: batchD, startAt: new Date(dueD).toISOString() });
    await stop(worker, 'SIGTERM');
    const queueKeys = await redis.keys('mailflow:email-send:*');
    if (queueKeys.length) await redis.del(...queueKeys);
    check('queue wiped from Redis while emails are pending', d.status === 201 && (await redis.keys('mailflow:email-send:*')).length === 0);
    worker = launch('worker');
    await waitFor('recovered deliveries', () => deliveredTo(batchD).length >= 2, 30_000);
    await sleep(1_500);
    const recovered = deliveredTo(batchD);
    check('reconciler rebuilds lost jobs from MySQL and sends them once', recovered.length === 2);
    check('recovered emails still respect their scheduled time', recovered.every((x) => x.at >= dueD - 50), `earliest ${Math.min(...recovered.map((x) => x.at)) - dueD} ms vs due`);

    // ---------------------------------------------------------- E. permanent SMTP failure
    const e = await api('POST', '/api/campaigns', { senderId, subject: 'Bounce check', bodyHtml: '<p>This one bounces</p>', recipients: ['bounce01@e2e.test'] });
    let failed: any;
    await waitFor('bounce to be marked failed', async () => {
      const list = await api('GET', '/api/emails?view=sent&status=failed');
      failed = list.json.items.find((i: any) => i.campaignId === e.json.campaignId);
      return Boolean(failed);
    }, 20_000);
    check('SMTP 550 marks the email failed without retry storms', failed?.status === 'failed' && failed.attempts === 1, failed?.lastError?.slice(0, 60));

    // ---------------------------------------------------------- F. read API
    const counts = await api('GET', '/api/emails/counts');
    check('counts endpoint', counts.json.sent >= 12 && counts.json.scheduled === 2, JSON.stringify(counts.json));
    const page1 = await api('GET', '/api/emails?view=sent&limit=5');
    const page2 = await api('GET', `/api/emails?view=sent&limit=5&cursor=${page1.json.nextCursor}`);
    const overlap = page1.json.items.some((x: any) => page2.json.items.some((y: any) => y.id === x.id));
    check('keyset pagination returns disjoint pages', page1.json.items.length === 5 && page2.json.items.length === 5 && !overlap);
    const scheduled = await api('GET', '/api/emails?view=scheduled');
    check('scheduled view lists future emails', scheduled.json.items.length === 2 && scheduled.json.items[0].status === 'scheduled');
    const search = await api('GET', '/api/emails/search?q=restart');
    check('search returns matches (Elasticsearch, or MySQL fallback when ES is absent)', search.json.items.length >= 2, `engine=${search.json.engine}`);
    const sentItem = page1.json.items.find((x: any) => x.status === 'sent');
    const detail = await api('GET', `/api/emails/${sentItem.id}`);
    check('detail includes sanitised body and Message-ID', typeof detail.json.bodyHtml === 'string' && /^<mf-\d+\./.test(detail.json.messageId ?? ''));
    const other = await api('GET', '/api/emails/999999');
    check('unknown email returns 404', other.status === 404);
    const bad = await api('POST', '/api/campaigns', { senderId, subject: 'x', bodyHtml: '<p>x</p>', recipients: ['not-an-email'] });
    check('invalid recipients rejected with a clear message', bad.status === 400, bad.json.error?.message);
    const xsrf = await api('POST', '/api/campaigns', { senderId }, { origin: 'https://evil.example' });
    check('cross-origin write blocked', xsrf.status === 403);
    const board = await fetch(`${BASE}/admin/queues`);
    const boardAuthed = await fetch(`${BASE}/admin/queues`, { headers: { authorization: `Basic ${Buffer.from('admin:e2e-password').toString('base64')}` } });
    check('Bull Board requires credentials', board.status === 401 && boardAuthed.status === 200);
    const dupIds = deliveries.map((x) => x.messageId);
    check('no Message-ID was ever delivered twice', new Set(dupIds).size === dupIds.length, `${dupIds.length} deliveries`);
  } finally {
    for (const p of procs) await stop(p, 'SIGTERM');
    smtp.close();
    slack.close();
    redis.disconnect();
    await db.end();
  }

  const failedChecks = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failedChecks.length}/${results.length} checks passed`);
  process.exit(failedChecks.length ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  for (const p of procs) p.kill('SIGKILL');
  process.exit(1);
});
