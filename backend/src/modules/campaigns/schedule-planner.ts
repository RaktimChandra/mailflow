/**
 * Computes the planned send time of every email in a campaign, applying the
 * campaign's own pacing (delay between emails) and hourly cap using the same
 * fixed-window rules as the Redis rate ledger. The ledger stays the authority
 * at send time (it also accounts for other campaigns sharing a sender); this
 * plan is what the user sees up front and what the delayed jobs are keyed to.
 */
export interface PlanInput {
  startAt: number; // epoch ms
  count: number;
  delayMs: number;
  hourlyLimit: number | null;
  windowMs: number;
}

export function planSendTimes({ startAt, count, delayMs, hourlyLimit, windowMs }: PlanInput): number[] {
  const times: number[] = new Array(count);
  let t = startAt;
  let window = Math.floor(t / windowMs);
  let usedInWindow = 0;

  for (let i = 0; i < count; i++) {
    if (i > 0) t += delayMs;
    let w = Math.floor(t / windowMs);
    if (w !== window) {
      window = w;
      usedInWindow = 0;
    }
    if (hourlyLimit && usedInWindow >= hourlyLimit) {
      t = (window + 1) * windowMs;
      w = window + 1;
      window = w;
      usedInWindow = 0;
    }
    times[i] = t;
    usedInWindow++;
  }
  return times;
}
