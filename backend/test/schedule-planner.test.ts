import { describe, expect, it } from 'vitest';
import { planSendTimes } from '../src/modules/campaigns/schedule-planner.js';

const H = 3_600_000;

describe('planSendTimes', () => {
  it('spaces emails by the configured delay', () => {
    expect(planSendTimes({ startAt: 0, count: 3, delayMs: 2_000, hourlyLimit: null, windowMs: H })).toEqual([0, 2_000, 4_000]);
  });

  it('rolls into the next window once the hourly limit is used up', () => {
    const times = planSendTimes({ startAt: 0, count: 5, delayMs: 1_000, hourlyLimit: 2, windowMs: H });
    expect(times).toEqual([0, 1_000, H, H + 1_000, 2 * H]);
  });

  it('jumps to the window boundary when the cap is hit mid-window, then resumes pacing', () => {
    const start = H - 5_000;
    const times = planSendTimes({ startAt: start, count: 4, delayMs: 1_000, hourlyLimit: 2, windowMs: H });
    expect(times).toEqual([start, start + 1_000, H, H + 1_000]);
  });

  it('lets pacing alone carry an email into the next window without a jump', () => {
    const start = H - 1_500;
    const times = planSendTimes({ startAt: start, count: 3, delayMs: 1_000, hourlyLimit: 2, windowMs: H });
    expect(times).toEqual([start, start + 1_000, start + 2_000]);
  });

  it('handles a 1000-email burst with no delay', () => {
    const times = planSendTimes({ startAt: 0, count: 1000, delayMs: 0, hourlyLimit: 200, windowMs: H });
    const perWindow = new Map<number, number>();
    for (const t of times) perWindow.set(Math.floor(t / H), (perWindow.get(Math.floor(t / H)) ?? 0) + 1);
    expect([...perWindow.values()]).toEqual([200, 200, 200, 200, 200]);
  });
});
