import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RateLedger, type LedgerScope } from '../src/queue/rate-ledger.js';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
let redis: Redis;
let available = true;

beforeAll(async () => {
  redis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
  } catch {
    available = false;
  }
});
afterAll(() => redis.disconnect());

const scope = (over: Partial<LedgerScope>): LedgerScope => ({
  kind: 'sender',
  id: randomUUID(),
  limit: 0,
  gapMs: 0,
  ...over,
});

describe('RateLedger (live Redis)', () => {
  it('never grants more than `limit` slots in a window, and rolls the rest into the next windows in order', async () => {
    if (!available) return;
    const W = 60_000;
    const ledger = new RateLedger(redis, W);
    const s = scope({ limit: 5 });

    const slots: number[] = [];
    for (let i = 0; i < 12; i++) slots.push((await ledger.reserve([s])).slotAt);

    const perWindow = new Map<number, number>();
    for (const t of slots) perWindow.set(Math.floor(t / W), (perWindow.get(Math.floor(t / W)) ?? 0) + 1);
    expect([...perWindow.values()]).toEqual([5, 5, 2]);
    // Non-decreasing: a backlog drains in submission order.
    expect([...slots].sort((a, b) => a - b)).toEqual(slots);
  });

  it('enforces the minimum gap between consecutive reservations', async () => {
    if (!available) return;
    const ledger = new RateLedger(redis, 3_600_000);
    const s = scope({ gapMs: 2_000 });
    const a = await ledger.reserve([s]);
    const b = await ledger.reserve([s]);
    const c = await ledger.reserve([s]);
    expect(b.slotAt - a.slotAt).toBe(2_000);
    expect(c.slotAt - b.slotAt).toBe(2_000);
    expect(a.waitMs).toBe(0);
  });

  it('satisfies every scope at once (sender cap and campaign pacing together)', async () => {
    if (!available) return;
    const W = 60_000;
    const ledger = new RateLedger(redis, W);
    const sender = scope({ kind: 'sender', limit: 3 });
    const campaign = scope({ kind: 'campaign', gapMs: 1_000 });
    const r = [];
    for (let i = 0; i < 4; i++) r.push(await ledger.reserve([sender, campaign]));
    expect(r[1]!.slotAt - r[0]!.slotAt).toBeGreaterThanOrEqual(1_000);
    // 4th email exceeds the sender cap and must land in a later window.
    expect(Math.floor(r[3]!.slotAt / W)).toBeGreaterThan(Math.floor(r[0]!.slotAt / W));
  });

  it('reports limitHit when the current window is full and saturates on the last slot', async () => {
    if (!available) return;
    const ledger = new RateLedger(redis, 3_600_000);
    const s = scope({ limit: 2 });
    const first = await ledger.reserve([s]);
    const second = await ledger.reserve([s]);
    const third = await ledger.reserve([s]);
    expect(first.outcomes[0]!.saturates).toBe(false);
    expect(second.outcomes[0]!.saturates).toBe(true);
    expect(third.outcomes[0]!.limitHit).toBe(true);
    expect(third.waitMs).toBeGreaterThan(0);
  });

  it('stays exact under concurrent reservations from many clients', async () => {
    if (!available) return;
    const W = 60_000;
    const clients = Array.from({ length: 8 }, () => new Redis(REDIS_URL));
    const ledgers = clients.map((c) => new RateLedger(c, W));
    const s = scope({ limit: 50 });
    const results = await Promise.all(
      Array.from({ length: 400 }, (_, i) => ledgers[i % ledgers.length]!.reserve([s])),
    );
    const perWindow = new Map<number, number>();
    for (const r of results) perWindow.set(r.windowIndex, (perWindow.get(r.windowIndex) ?? 0) + 1);
    for (const count of perWindow.values()) expect(count).toBeLessThanOrEqual(50);
    expect([...perWindow.values()].reduce((a, b) => a + b, 0)).toBe(400);
    clients.forEach((c) => c.disconnect());
  });
});
