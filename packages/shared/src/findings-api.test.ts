import { describe, expect, it } from 'vitest';
import { FindingsIngestRequestSchema } from './findings-api.js';
import { buildMaskedSnippet } from './mask.js';
import type { NormalizedFinding } from './finding.js';

// Obviously fake credential-shaped value; must never appear in an error message.
const FAKE_SECRET = 'AKIAIOSFODNN7EXAMPLE';

function finding(over: Partial<NormalizedFinding> = {}): NormalizedFinding {
  return {
    scanner: 'gitleaks',
    scannerVersion: '8.0.0-test',
    ruleId: 'aws-access-token',
    moduleId: '06',
    title: 'Hardcoded AWS access key',
    severity: 'high',
    confidence: 'likely',
    file: 'src/config.ts',
    line: 3,
    evidence: { snippet: buildMaskedSnippet('aws-access-token'), masked: true },
    ...over,
  };
}
const req = (findings: NormalizedFinding[], moduleId = '06') => ({
  moduleId,
  scanner: 'gitleaks',
  scannerVersion: '8.0.0-test',
  findings,
});

describe('FindingsIngestRequestSchema', () => {
  it('accepts a valid masked module 06 request', () => {
    expect(FindingsIngestRequestSchema.safeParse(req([finding()])).success).toBe(true);
  });

  it('rejects an unmasked snippet without echoing it', () => {
    const r = FindingsIngestRequestSchema.safeParse(
      req([finding({ evidence: { snippet: FAKE_SECRET, masked: true } })]),
    );
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.message).not.toContain(FAKE_SECRET);
      expect(JSON.stringify(r.error.issues)).not.toContain(FAKE_SECRET);
    }
  });

  it('rejects masked=false and missing evidence', () => {
    expect(FindingsIngestRequestSchema.safeParse(req([finding({ evidence: { snippet: '************', masked: false } })])).success).toBe(false);
    expect(FindingsIngestRequestSchema.safeParse(req([finding({ evidence: undefined })])).success).toBe(false);
  });

  it('rejects raw output', () => {
    expect(FindingsIngestRequestSchema.safeParse(req([finding({ raw: { Match: 'x' } })])).success).toBe(false);
  });

  it('rejects a title or description that looks like a credential', () => {
    expect(FindingsIngestRequestSchema.safeParse(req([finding({ title: `Key ${FAKE_SECRET}` })])).success).toBe(false);
    const r = FindingsIngestRequestSchema.safeParse(req([finding({ description: `value ${FAKE_SECRET}` })]));
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.message).not.toContain(FAKE_SECRET);
  });

  it('does not apply the mask rule to other modules', () => {
    const f = finding({ moduleId: '01', ruleId: 'xss', evidence: { snippet: 'innerHTML = userInput', masked: false }, raw: { a: 1 } });
    expect(FindingsIngestRequestSchema.safeParse(req([f], '01')).success).toBe(true);
  });
});
