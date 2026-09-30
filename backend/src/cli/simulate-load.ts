import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { RateLedger } from '../queue/rate-ledger.js';

/**
 * Load simulation against the real rate ledger in Redis, without sending mail.
 * Schedules N emails "at the same instant" from C parallel workers and prints
 * how they are spread across windows. Keys use a throwaway scope id.
 *
 *   npm run simulate:load -- --emails 1000 --limit 200 --gap 0 --workers 8
 */
function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? Number(process.argv[i + 1]) : fallback;
}

// Only needs Redis, so it reads its own settings instead of the full app config.
const envNum = (key: string, fallback: number) => Number(process.env[key] ?? fallback);

async function main() {
  const emails = arg('emails', 1000);
  const limit = arg('limit', envNum('MAX_EMAILS_PER_HOUR_PER_SENDER', 200));
  const gap = arg('gap', envNum('MIN_DELAY_BETWEEN_SENDS_MS', 2000));
  const workers = arg('workers', envNum('WORKER_CONCURRENCY', 5));
  const windowMs = arg('window', envNum('RATE_LIMIT_WINDOW_MS', 3_600_000));

  const clients = Array.from({ length: workers }, () => new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379'));
  const ledgers = clients.map((c) => new RateLedger(c, windowMs));
  const scope = { kind: 'sender' as const, id: `sim-${randomUUID()}`, limit, gapMs: gap };

  const started = Date.now();
  const results = await Promise.all(Array.from({ length: emails }, (_, i) => ledgers[i % workers]!.reserve([scope])));
  const elapsed = Date.now() - started;

  const perWindow = new Map<number, { count: number; first: number; last: number }>();
  for (const r of results) {
    const w = perWindow.get(r.windowIndex) ?? { count: 0, first: Infinity, last: 0 };
    w.count++;
    w.first = Math.min(w.first, r.slotAt);
    w.last = Math.max(w.last, r.slotAt);
    perWindow.set(r.windowIndex, w);
  }
  const slots = results.map((r) => r.slotAt).sort((a, b) => a - b);
  const minSpacing = slots.slice(1).reduce((m, t, i) => Math.min(m, t - slots[i]!), Infinity);

  console.log(`\n${emails} emails, limit ${limit}/window, min gap ${gap} ms, ${workers} concurrent workers, window ${windowMs / 60_000} min`);
  console.log(`Reserved in ${elapsed} ms (${Math.round((emails / elapsed) * 1000)} reservations/s)\n`);
  console.log('window start (UTC)        emails   first slot   last slot');
  for (const [w, s] of [...perWindow.entries()].sort((a, b) => a[0] - b[0])) {
    const start = new Date(w * windowMs).toISOString().replace('T', ' ').slice(0, 19);
    const fmt = (t: number) => new Date(t).toISOString().slice(11, 19);
    console.log(`${start}   ${String(s.count).padStart(6)}   ${fmt(s.first)}     ${fmt(s.last)}`);
  }
  const maxInWindow = Math.max(...[...perWindow.values()].map((s) => s.count));
  console.log(`\nMax per window: ${maxInWindow} (limit ${limit}) -> ${maxInWindow <= limit ? 'OK' : 'VIOLATED'}`);
  if (gap > 0) console.log(`Min spacing between sends: ${minSpacing} ms (gap ${gap}) -> ${minSpacing >= gap ? 'OK' : 'VIOLATED'}`);
  console.log('Dropped: 0 (every email received a slot)\n');

  clients.forEach((c) => c.disconnect());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
