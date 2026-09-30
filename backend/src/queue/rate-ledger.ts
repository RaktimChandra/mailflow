import type { Redis } from 'ioredis';

/**
 * Slot-reservation rate ledger.
 *
 * Instead of asking "may I send right now?" and bouncing jobs around when the
 * answer is no, every job atomically *reserves the earliest slot* that satisfies
 * all of its constraints at once:
 *
 *   - pacing: at least `gapMs` after the previous reservation in the same scope
 *   - volume: fewer than `limit` reservations in the slot's fixed window
 *
 * Scopes are independent ledgers (a sender, a campaign, optionally global).
 * The Lua script walks forward in time until one instant satisfies every scope,
 * then commits the reservation to all of them in the same atomic step.
 *
 * Why this shape:
 *   - Limits can never be exceeded, even with many workers on many hosts:
 *     the check and the increment are one atomic Redis operation.
 *   - Order is preserved: jobs reserve in the order they are processed, so a
 *     backlog drains into consecutive future slots instead of stampeding at
 *     the top of the next hour.
 *   - Time comes from Redis (TIME), so workers with skewed clocks agree.
 *   - A deferred job already knows its exact slot, so it sleeps once as a
 *     BullMQ delayed job instead of polling.
 */
const RESERVE_LUA = `
local t0 = redis.call('TIME')
local now = tonumber(t0[1]) * 1000 + math.floor(tonumber(t0[2]) / 1000)
local W = tonumber(ARGV[1])
local n = tonumber(ARGV[2])
local scopes = {}
for i = 1, n do
  local b = 2 + (i - 1) * 3
  scopes[i] = { p = ARGV[b + 1], limit = tonumber(ARGV[b + 2]), gap = tonumber(ARGV[b + 3]) }
end

local nowWindow = math.floor(now / W)
local t = now
local hit = {}
local guard = 0
while true do
  guard = guard + 1
  if guard > 100000 then return redis.error_reply('ledger: no slot found within search bound') end
  local moved = false
  for i = 1, n do
    local s = scopes[i]
    if s.gap > 0 then
      local pace = tonumber(redis.call('GET', s.p .. ':pace') or '-1')
      if pace >= 0 and t < pace + s.gap then
        t = pace + s.gap
        moved = true
      end
    end
    if s.limit > 0 then
      local w = math.floor(t / W)
      local used = tonumber(redis.call('GET', s.p .. ':w:' .. w) or '0')
      if used >= s.limit then
        if w == nowWindow then hit[i] = 1 end
        t = (w + 1) * W
        moved = true
      end
    end
  end
  if not moved then break end
end

local out = { t, now }
local w = math.floor(t / W)
for i = 1, n do
  local s = scopes[i]
  local used = 0
  if s.limit > 0 then
    local key = s.p .. ':w:' .. w
    used = redis.call('INCR', key)
    redis.call('PEXPIRE', key, (w + 1) * W - now + W)
  end
  if s.gap > 0 then
    local pace = tonumber(redis.call('GET', s.p .. ':pace') or '-1')
    if t > pace then
      redis.call('SET', s.p .. ':pace', t, 'PX', math.max(t - now, 0) + s.gap + W)
    end
  end
  table.insert(out, used)
  table.insert(out, hit[i] or 0)
end
return out
`;

export type ScopeKind = 'sender' | 'campaign' | 'global';

export interface LedgerScope {
  kind: ScopeKind;
  /** Stable id within the kind, e.g. the sender id. */
  id: string;
  /** Max reservations per window; 0 disables the volume check for this scope. */
  limit: number;
  /** Minimum spacing between reservations in this scope; 0 disables pacing. */
  gapMs: number;
}

export interface ScopeOutcome {
  scope: LedgerScope;
  /** Reservations in the slot's window after this one (0 when the scope has no limit). */
  used: number;
  /** True when the current window was already full for this scope. */
  limitHit: boolean;
  /** True when this reservation took the last available place in its window. */
  saturates: boolean;
}

export interface Reservation {
  /** Reserved instant, Redis clock, epoch ms. */
  slotAt: number;
  /** Redis clock at reservation time, epoch ms. */
  redisNow: number;
  /** Delay from now until the slot, clock-skew free. */
  waitMs: number;
  windowIndex: number;
  outcomes: ScopeOutcome[];
}

export const scopePrefix = (scope: Pick<LedgerScope, 'kind' | 'id'>) => `mf:rl:{${scope.kind}:${scope.id}}`;

export class RateLedger {
  constructor(
    private readonly redis: Redis,
    readonly windowMs: number,
  ) {
    this.redis.defineCommand('mfReserveSlot', { numberOfKeys: 0, lua: RESERVE_LUA });
  }

  async reserve(scopes: readonly LedgerScope[]): Promise<Reservation> {
    if (scopes.length === 0) throw new Error('reserve() needs at least one scope');
    const args: (string | number)[] = [this.windowMs, scopes.length];
    for (const s of scopes) args.push(scopePrefix(s), s.limit, s.gapMs);

    const raw = (await (this.redis as unknown as Record<string, (...a: unknown[]) => Promise<number[]>>)
      .mfReserveSlot!(...args)) as number[];

    const slotAt = Number(raw[0]);
    const redisNow = Number(raw[1]);
    const outcomes = scopes.map((scope, i) => {
      const used = Number(raw[2 + i * 2]);
      return {
        scope,
        used,
        limitHit: Number(raw[3 + i * 2]) === 1,
        saturates: scope.limit > 0 && used === scope.limit,
      };
    });
    return {
      slotAt,
      redisNow,
      waitMs: Math.max(0, slotAt - redisNow),
      windowIndex: Math.floor(slotAt / this.windowMs),
      outcomes,
    };
  }

  /** Reservations recorded for a scope in the window containing `at`. */
  async usage(scope: Pick<LedgerScope, 'kind' | 'id'>, at = Date.now()): Promise<number> {
    const w = Math.floor(at / this.windowMs);
    return Number((await this.redis.get(`${scopePrefix(scope)}:w:${w}`)) ?? 0);
  }

  windowOf(at: number): number {
    return Math.floor(at / this.windowMs);
  }

  windowStart(index: number): number {
    return index * this.windowMs;
  }
}
