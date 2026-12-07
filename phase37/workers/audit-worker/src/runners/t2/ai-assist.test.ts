// WRITTEN, NOT RUN.
import { describe, expect, it } from 'vitest';
import type { NormalizedFinding } from '@audit/shared';
import { aiAssistEnabled, collectAiHints, validateHints } from './ai-assist.js';

const finding = (over: Partial<NormalizedFinding> = {}): NormalizedFinding => ({
  scanner: 'semgrep',
  scannerVersion: '1',
  ruleId: 't2-auth-jwt-alg-none',
  moduleId: '02',
  title: 't',
  severity: 'high',
  confidence: 'likely',
  file: 'src/a.ts',
  line: 10,
  endLine: 12,
  ...over,
});

describe('aiAssistEnabled', () => {
  it('is false unless the flag is exactly "true"', () => {
    expect(aiAssistEnabled({})).toBe(false);
    expect(aiAssistEnabled({ FEATURE_AI_ENABLED: 'false' })).toBe(false);
    expect(aiAssistEnabled({ FEATURE_AI_ENABLED: '1' })).toBe(false);
    expect(aiAssistEnabled({ FEATURE_AI_ENABLED: 'true' })).toBe(true);
  });
});

describe('validateHints', () => {
  const ok = { ruleId: 't2-auth-jwt-alg-none', file: 'src/a.ts', startLine: 10, endLine: 11, summary: 'Explains it.', confidence: 'high' };
  it('keeps a linked hint and forces the label', () => {
    const { hints, dropped } = validateHints([{ ...ok, label: 'human-verified' }], [finding()]);
    expect(dropped).toBe(0);
    expect(hints[0]).toMatchObject({ label: 'AI-generated', kind: 'explanation', confidence: 'high' });
  });
  it('drops hints outside the finding range, for another file, or with an empty summary', () => {
    const { hints, dropped } = validateHints(
      [{ ...ok, startLine: 99, endLine: 99 }, { ...ok, file: 'src/b.ts' }, { ...ok, summary: '   ' }, 'junk', null],
      [finding()],
    );
    expect(hints).toEqual([]);
    expect(dropped).toBe(5);
  });
  it('strips unknown keys so a hint cannot carry severity or status; clips and cleans the summary', () => {
    const { hints } = validateHints([{ ...ok, severity: 'critical', status: 'fixed', outcome: 'passed', summary: `a\u0000${'x'.repeat(800)}` }], [finding()]);
    expect(Object.keys(hints[0]!).sort()).toEqual(['confidence', 'endLine', 'file', 'kind', 'label', 'ruleId', 'startLine', 'summary']);
    expect(hints[0]!.summary.length).toBeLessThanOrEqual(500);
    expect(hints[0]!.summary).not.toContain('\u0000');
  });
  it('unknown confidence falls back to low', () => {
    expect(validateHints([{ ...ok, confidence: 'certain' }], [finding()]).hints[0]!.confidence).toBe('low');
  });
});

describe('collectAiHints', () => {
  const noHyp = () => false;
  it('disabled without helper, without flag, or without findings', async () => {
    const signal = new AbortController().signal;
    const ai = { suggest: async () => [] };
    expect((await collectAiHints('02', undefined, [finding()], signal, noHyp, { FEATURE_AI_ENABLED: 'true' })).status).toBe('disabled');
    expect((await collectAiHints('02', ai, [finding()], signal, noHyp, {})).status).toBe('disabled');
    expect((await collectAiHints('02', ai, [], signal, noHyp, { FEATURE_AI_ENABLED: 'true' })).status).toBe('disabled');
  });
  it('a non-array result is a failure, not a crash', async () => {
    const ai = { suggest: async () => 'oops' as unknown as unknown[] };
    expect((await collectAiHints('02', ai, [finding()], new AbortController().signal, noHyp, { FEATURE_AI_ENABLED: 'true' })).status).toBe('failed');
  });
});
