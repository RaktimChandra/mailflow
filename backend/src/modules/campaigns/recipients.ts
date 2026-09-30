/**
 * Pragmatic address check: one "@", a dotted domain, no whitespace, sane length.
 * Full RFC 5322 acceptance would let through addresses no real provider accepts,
 * and deliverability is the whole point of the product.
 */
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_RE.test(value);
}

export interface NormalizedRecipients {
  valid: string[];
  invalid: string[];
  duplicates: number;
}

/** Lower-cases, trims, validates and de-duplicates while preserving first-seen order. */
export function normalizeRecipients(input: readonly string[]): NormalizedRecipients {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  let duplicates = 0;
  for (const raw of input) {
    const email = raw.trim().toLowerCase();
    if (!email) continue;
    if (!isValidEmail(email)) {
      invalid.push(raw.trim());
      continue;
    }
    if (seen.has(email)) {
      duplicates++;
      continue;
    }
    seen.add(email);
    valid.push(email);
  }
  return { valid, invalid, duplicates };
}
