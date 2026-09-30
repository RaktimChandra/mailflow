import Papa from 'papaparse';

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const CANDIDATE_RE = /[^\s,;<>"']+@[^\s,;<>"']+/g;

export const isEmail = (v: string) => v.length <= 254 && EMAIL_RE.test(v);

export interface ParsedRecipients {
  valid: string[];
  invalid: number;
  duplicates: number;
}

/** Normalises, validates and de-duplicates, keeping the first-seen order. */
export function collectRecipients(values: Iterable<string>, existing: readonly string[] = []): ParsedRecipients {
  const seen = new Set(existing);
  const valid: string[] = [];
  let invalid = 0;
  let duplicates = 0;
  for (const raw of values) {
    const email = raw.trim().toLowerCase().replace(/^mailto:/, '');
    if (!email) continue;
    if (!isEmail(email)) {
      invalid++;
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

/** Splits pasted or typed text ("a@x.com, b@y.com; c@z.com") into candidates. */
export function splitTyped(text: string): string[] {
  return text.split(/[\s,;]+/).filter(Boolean);
}

/**
 * Reads a CSV (or plain list) and pulls every email-looking value out of any
 * column, so header names and column order do not matter.
 */
export function parseRecipientFile(file: File): Promise<string[]> {
  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(file, {
      skipEmptyLines: true,
      complete: (result) => {
        const found: string[] = [];
        for (const row of result.data) {
          for (const cell of row) {
            const matches = String(cell).match(CANDIDATE_RE);
            if (matches) found.push(...matches);
          }
        }
        resolve(found);
      },
      error: (err) => reject(err),
    });
  });
}
