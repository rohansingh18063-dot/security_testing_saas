import { describe, expect, it } from 'vitest';
import { REJECTION_CODES } from '../../packages/shared/src/ingest';
import { HOSTILE_CASES } from './src/cases';

// Codes an archive cannot trigger: antivirus runs after the validator, and
// internal_error is the catch-all for validator faults.
const NOT_ARCHIVE_TRIGGERED = new Set<string>(['malware_detected', 'internal_error']);

describe('corpus covers every rejection code', () => {
  it('has at least one single-code case for each archive-triggered code', () => {
    const covered = new Set<string>(HOSTILE_CASES.flatMap((c) => (typeof c.expect === 'string' ? [c.expect] : [])));
    const missing = REJECTION_CODES.filter((code) => !NOT_ARCHIVE_TRIGGERED.has(code) && !covered.has(code));
    // If this fails you added a rejection code: add a hostile case for it in src/cases.ts.
    expect(missing).toEqual([]);
  });

  it('does not reference codes that no longer exist', () => {
    const known = new Set<string>(REJECTION_CODES);
    for (const c of HOSTILE_CASES) {
      for (const code of Array.isArray(c.expect) ? c.expect : [c.expect]) {
        expect(known.has(code), `${c.name}: unknown code ${code}`).toBe(true);
      }
    }
  });

  it('has unique case names', () => {
    const names = HOSTILE_CASES.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
