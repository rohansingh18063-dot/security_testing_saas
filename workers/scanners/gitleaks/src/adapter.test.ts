import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { containsLikelySecret, isMaskedSnippet, MASK_FIXED } from '@audit/shared';
import { gitleaksAdapter } from './adapter.js';

const samplePath = fileURLToPath(new URL('../samples/raw-output.json', import.meta.url));
const rawText = readFileSync(samplePath, 'utf8');
const ctx = { targetRoot: '/scan' };

/** Collect every string value (keys excluded) of a JSON-like structure. */
function allStrings(v: unknown, acc: string[] = []): string[] {
  if (typeof v === 'string') acc.push(v);
  else if (Array.isArray(v)) v.forEach((x) => allStrings(x, acc));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => allStrings(x, acc));
  return acc;
}

describe('gitleaksAdapter', () => {
  it('maps fields, relativizes paths and sorts deterministically', () => {
    const out = gitleaksAdapter.parse(rawText, ctx);
    expect(out).toHaveLength(3);
    // Sorted by file: ".env" < "server/payments.py" < "src/config/aws.js".
    expect(out.map((f) => f.file)).toEqual(['.env', 'server/payments.py', 'src/config/aws.js']);
    expect(out[2]).toMatchObject({
      scanner: 'gitleaks',
      moduleId: '06',
      ruleId: 'aws-access-token',
      line: 12,
      endLine: 12,
      cwe: ['CWE-798'],
      severity: 'high',
      confidence: 'likely',
    });
    expect(out[0]).toMatchObject({ ruleId: 'generic-api-key', severity: 'medium', confidence: 'potential' });
  });

  it('uses fixed titles and descriptions only', () => {
    const [generic, , aws] = gitleaksAdapter.parse(rawText, ctx);
    expect(aws!.title).toBe('AWS access key in code');
    const fixed = 'Possible hard-coded secret detected. The value is never stored.';
    expect(aws!.description).toBe(fixed);
    expect(generic!.description).toBe(fixed);
  });

  it('emits the exact rule-derived mask: public prefix + 12 stars', () => {
    const out = gitleaksAdapter.parse(rawText, ctx);
    const byRule = Object.fromEntries(out.map((f) => [f.ruleId, f.evidence]));
    expect(byRule['aws-access-token']).toEqual({ masked: true, snippet: 'AKIA' + MASK_FIXED });
    expect(byRule['stripe-access-token']).toEqual({ masked: true, snippet: 'sk_l' + MASK_FIXED });
    expect(byRule['generic-api-key']).toEqual({ masked: true, snippet: MASK_FIXED });
    for (const f of out) expect(isMaskedSnippet(f.evidence?.snippet)).toBe(true);
  });

  it('has no raw field at all and no secret-looking string anywhere', () => {
    for (const f of gitleaksAdapter.parse(rawText, ctx)) {
      expect('raw' in f).toBe(false);
      const { file: _file, ...rest } = f; // paths are not secrets; everything else is checked
      for (const s of allStrings(rest)) expect(containsLikelySecret(s)).toBe(false);
    }
  });

  it('never copies Secret, Match, Description or Fingerprint text, even from an unredacted report', () => {
    // Simulates a misconfigured run without --redact: the adapter must still not leak.
    const FAKE = 'FAKEVALUE_0123456789abcdefghij';
    const unredacted = JSON.parse(rawText).map((r: Record<string, unknown>) => ({
      ...r,
      Secret: FAKE,
      Match: `key = "${FAKE}"`,
      Line: `key = "${FAKE}"`,
      Description: `leaked ${FAKE}`,
    }));
    const serialized = JSON.stringify(gitleaksAdapter.parse(unredacted, ctx));
    expect(serialized).not.toContain('FAKEVALUE');
    expect(serialized).not.toContain('leaked');
    expect(serialized).not.toContain('/scan/');
  });

  it('still masks findings of an unknown rule id, and neutralises hostile rule ids', () => {
    const out = gitleaksAdapter.parse(
      [
        { RuleID: 'brand-new-rule', File: '/scan/a.txt', StartLine: 1, EndLine: 1 },
        { RuleID: 'Evil Rule AKIAABCDEFGHIJKLMNOP', File: './b.txt', StartLine: 2, EndLine: 2 },
      ],
      ctx,
    );
    expect(out).toHaveLength(2);
    expect(out[0]!.evidence).toEqual({ masked: true, snippet: MASK_FIXED });
    expect(out[0]!.title).toBe('Possible hard-coded secret');
    expect(out[1]!.ruleId).toBe('unknown');
    expect(out[1]!.file).toBe('b.txt');
    expect(JSON.stringify(out)).not.toContain('AKIAABCDEFGHIJKLMNOP');
  });

  it('skips records without a file and sorts by line then rule within a file', () => {
    const out = gitleaksAdapter.parse(
      [
        { RuleID: 'generic-api-key', File: '', StartLine: 1, EndLine: 1 },
        { RuleID: 'generic-api-key', File: '/scan/x.js', StartLine: 9, EndLine: 9 },
        { RuleID: 'aws-access-token', File: '/scan/x.js', StartLine: 3, EndLine: 3 },
      ],
      ctx,
    );
    expect(out.map((f) => f.line)).toEqual([3, 9]);
  });

  it('accepts a parsed object and handles empty output', () => {
    expect(gitleaksAdapter.parse(JSON.parse(rawText), ctx)).toHaveLength(3);
    expect(gitleaksAdapter.parse('', ctx)).toEqual([]);
    expect(gitleaksAdapter.parse('null', ctx)).toEqual([]);
    expect(gitleaksAdapter.parse('[]', ctx)).toEqual([]);
  });

  it('rejects malformed output', () => {
    expect(() => gitleaksAdapter.parse('{not json', ctx)).toThrow(/gitleaks/);
    expect(() => gitleaksAdapter.parse('{"a":1}', ctx)).toThrow(/array/);
  });
});
