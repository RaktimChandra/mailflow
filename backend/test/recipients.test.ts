import { describe, expect, it } from 'vitest';
import { normalizeRecipients } from '../src/modules/campaigns/recipients.js';

describe('normalizeRecipients', () => {
  it('lower-cases, de-duplicates and keeps first-seen order', () => {
    const r = normalizeRecipients(['B@x.io', 'a@x.io', 'b@X.io', '  c@x.io ']);
    expect(r.valid).toEqual(['b@x.io', 'a@x.io', 'c@x.io']);
    expect(r.duplicates).toBe(1);
  });

  it('separates invalid addresses', () => {
    const r = normalizeRecipients(['ok@mail.com', 'nope', 'a@b', 'x y@z.com', '']);
    expect(r.valid).toEqual(['ok@mail.com']);
    expect(r.invalid).toEqual(['nope', 'a@b', 'x y@z.com']);
  });
});
