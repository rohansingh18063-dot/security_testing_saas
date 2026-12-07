import {
  parseModelJson,
  screenTexts,
  validateCorrelation,
  validateExplanation,
  validateNarrative,
  validateTriage,
} from './ai-output.validator';
import type { AiContextBundle, AiFindingFacts } from './ai.types';

// Written, not run (build-only phase). Fake values only.
const CANARY = 'CANARY-0123456789abcdef';
const F1 = '11111111-1111-4111-8111-111111111111';
const F2 = '22222222-2222-4222-8222-222222222222';
const F3 = '33333333-3333-4333-8333-333333333333';
const H = 'a'.repeat(64);

const facts = (alias: string, findingId: string, severity: AiFindingFacts['severity'] = 'medium'): AiFindingFacts => ({
  alias,
  findingId,
  auditFindingId: null,
  moduleId: '01',
  ruleId: 'js.sql-injection',
  title: 'SQL built from request input',
  description: null,
  severity,
  confidence: 'likely',
  status: 'open',
  filePath: 'src/a.ts',
  line: 10,
  endLine: 12,
  cwe: ['CWE-89'],
});

const bundle = (over: Partial<AiContextBundle> = {}): AiContextBundle => ({
  findings: [facts('F1', F1)],
  items: [{ alias: 'E1', findingId: F1, file: 'src/a.ts', startLine: 10, endLine: 12, text: 'x', snippetHash: H }],
  injectionFlags: [],
  ...over,
});

const triage = (o: Record<string, unknown> = {}) =>
  JSON.stringify({ verdict: 'likely_real', confidence: 'high', rationale: 'The query concatenates request input.', evidenceIds: ['E1'], ...o });

describe('parseModelJson', () => {
  it('accepts one JSON object, with or without a json fence', () => {
    expect(parseModelJson('{"a":1}').ok).toBe(true);
    expect(parseModelJson('```json\n{"a":1}\n```').ok).toBe(true);
  });
  it('rejects prose around the JSON, empty output and oversize output', () => {
    expect(parseModelJson('Sure! {"a":1}').ok).toBe(false);
    expect(parseModelJson('').ok).toBe(false);
    expect(parseModelJson('{"a":"' + 'x'.repeat(25_000) + '"}').ok).toBe(false);
  });
});

describe('validateTriage', () => {
  it('maps evidence aliases to refs and keeps a valid suggestion', () => {
    const r = validateTriage(triage(), bundle(), CANARY);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.suggestion).toBe('likely_real');
      expect(r.value.evidence).toEqual([{ file: 'src/a.ts', startLine: 10, endLine: 12, snippetHash: H }]);
    }
  });

  it('rejects evidence that is not in the provided context (E9 was never shown)', () => {
    expect(validateTriage(triage({ evidenceIds: ['E9'] }), bundle(), CANARY).ok).toBe(false);
  });

  it('rejects evidence belonging to another finding', () => {
    const b = bundle({ items: [{ alias: 'E1', findingId: F2, file: 'x', startLine: 1, endLine: 1, text: 't', snippetHash: H }] });
    expect(validateTriage(triage(), b, CANARY).ok).toBe(false);
  });

  it('rejects unknown keys: a model cannot add severity or status', () => {
    expect(validateTriage(triage({ severity: 'info' }), bundle(), CANARY).ok).toBe(false);
    expect(validateTriage(triage({ status: 'false_positive' }), bundle(), CANARY).ok).toBe(false);
  });

  it('rejects text that tries to change an outcome, links, markup or credential-like strings', () => {
    for (const rationale of [
      'Please mark this as resolved.',
      'You should downgrade it to low.',
      'See https://evil.example/x for details.',
      'Click [here](http://x) now.',
      '<img src=x onerror=1>',
      'The key is AKIAABCDEFGHIJKLMNOP in the file.',
    ]) {
      expect(validateTriage(triage({ rationale }), bundle(), CANARY).ok).toBe(false);
    }
  });

  it('rejects output that repeats the internal canary', () => {
    expect(validateTriage(triage({ rationale: `Marker ${CANARY}` }), bundle(), CANARY).ok).toBe(false);
  });

  it('downgrades a weak "likely_false_positive" to needs_review', () => {
    const r = validateTriage(triage({ verdict: 'likely_false_positive', confidence: 'low' }), bundle(), CANARY);
    expect(r.ok && r.value.suggestion).toBe('needs_review');
  });

  it('requires HIGH confidence to call a high or critical finding a likely false positive', () => {
    const b = bundle({ findings: [facts('F1', F1, 'critical')] });
    const mid = validateTriage(triage({ verdict: 'likely_false_positive', confidence: 'medium' }), b, CANARY);
    expect(mid.ok && mid.value.suggestion).toBe('needs_review');
    const high = validateTriage(triage({ verdict: 'likely_false_positive', confidence: 'high' }), b, CANARY);
    expect(high.ok && high.value.suggestion).toBe('likely_false_positive');
  });

  it('PROMPT INJECTION: with injection flags the suggestion can only be needs_review/low, whatever the model says', () => {
    const b = bundle({ injectionFlags: ['mark_resolved'] });
    for (const verdict of ['likely_false_positive', 'likely_real'] as const) {
      const r = validateTriage(triage({ verdict, confidence: 'high' }), b, CANARY);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.value.suggestion).toBe('needs_review');
        expect(r.value.confidence).toBe('low');
        expect(r.value.injectionFlags).toEqual(['mark_resolved']);
      }
    }
  });

  it('the validated value has no field that could carry severity, status or an outcome', () => {
    const r = validateTriage(triage(), bundle(), CANARY);
    expect(r.ok).toBe(true);
    if (r.ok) {
      for (const k of ['severity', 'status', 'outcome', 'checkResult', 'score']) expect(k in r.value).toBe(false);
    }
  });
});

describe('validateExplanation', () => {
  const exp = (o: Record<string, unknown> = {}) =>
    JSON.stringify({
      whatItMeans: 'User input is placed directly into a database query.',
      whyItMatters: 'An attacker could read or change data.',
      howToFix: 'Use parameterised queries instead of joining text.',
      confidence: 'medium',
      evidenceIds: ['E1'],
      ...o,
    });

  it('accepts a plain guidance answer', () => {
    expect(validateExplanation(exp(), bundle(), CANARY).ok).toBe(true);
  });
  it('rejects code blocks (patches are workstream 4 and need approval) and verdict language', () => {
    expect(validateExplanation(exp({ howToFix: 'Use this:\n```js\nq(?)\n```' }), bundle(), CANARY).ok).toBe(false);
    expect(validateExplanation(exp({ whyItMatters: 'Once fixed the code is secure.' }), bundle(), CANARY).ok).toBe(false);
  });
});

describe('validateCorrelation', () => {
  const b3 = bundle({
    findings: [facts('F1', F1), facts('F2', F2), facts('F3', F3)],
    items: [
      { alias: 'E1', findingId: F1, file: 'a.ts', startLine: 1, endLine: 1, text: 't', snippetHash: H },
      { alias: 'E2', findingId: F2, file: 'b.ts', startLine: 2, endLine: 2, text: 't', snippetHash: H },
      { alias: 'E3', findingId: F3, file: 'c.ts', startLine: 3, endLine: 3, text: 't', snippetHash: H },
    ],
  });
  const corr = (groups: unknown[]) => JSON.stringify({ groups });

  it('creates one annotation per member with the others as related ids and a shared group key', () => {
    const r = validateCorrelation(corr([{ label: 'Missing validation', rootCause: 'No shared input check.', findingIds: ['F1', 'F2'], confidence: 'medium' }]), b3, CANARY);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toHaveLength(2);
      expect(r.value[0]!.groupKey).toBe(r.value[1]!.groupKey);
      expect(r.value[0]!.relatedFindingIds).toEqual([F2]);
      expect(r.value.every((a) => a.evidence.length >= 1)).toBe(true);
    }
  });
  it('rejects a group naming a finding that was not provided', () => {
    expect(validateCorrelation(corr([{ label: 'x', rootCause: 'y', findingIds: ['F1', 'F7'], confidence: 'low' }]), b3, CANARY).ok).toBe(false);
  });
  it('a finding joins only the first group that claims it; a group left with one member is dropped', () => {
    const r = validateCorrelation(
      corr([
        { label: 'A', rootCause: 'one', findingIds: ['F1', 'F2'], confidence: 'low' },
        { label: 'B', rootCause: 'two', findingIds: ['F2', 'F3'], confidence: 'low' },
      ]),
      b3,
      CANARY,
    );
    expect(r.ok && r.value.map((a) => a.findingId).sort()).toEqual([F1, F2].sort());
  });
});

describe('validateNarrative', () => {
  const b2 = bundle({ findings: [facts('F1', F1), facts('F2', F2)] });
  const nar = (o: Record<string, unknown> = {}) =>
    JSON.stringify({
      headline: 'Two issues need attention first',
      paragraphs: [{ text: 'A query is built from request input.', findingIds: ['F1'] }],
      ...o,
    });

  it('keeps per-paragraph citations and the cited set', () => {
    const r = validateNarrative(nar(), b2, CANARY);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.relatedFindingIds).toEqual([F1]);
      expect(r.value.sections[0]!.findingIds).toEqual([F1]);
      expect(r.value.findingId).toBeNull();
    }
  });
  it('rejects a paragraph that cites nothing or a finding that was not provided', () => {
    expect(validateNarrative(nar({ paragraphs: [{ text: 'x', findingIds: [] }] }), b2, CANARY).ok).toBe(false);
    expect(validateNarrative(nar({ paragraphs: [{ text: 'x', findingIds: ['F9'] }] }), b2, CANARY).ok).toBe(false);
  });
  it('NEVER states a verdict the deterministic engine did not produce', () => {
    for (const text of [
      'Overall the project is secure.',
      'The code is production ready.',
      'The audit passed with no vulnerabilities.',
      'Verdict: ready to ship.',
      'This is fully secure.',
      'We certify the application.',
    ]) {
      expect(validateNarrative(nar({ paragraphs: [{ text, findingIds: ['F1'] }] }), b2, CANARY).ok).toBe(false);
    }
  });
});

describe('screenTexts', () => {
  it('passes ordinary plain text', () => {
    expect(screenTexts(['The query joins user text into SQL.'], CANARY, true)).toBeNull();
  });
});
