import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { redactText } from '../llm/redaction/redactor';
import { validateExplanation, validateNarrative, validateTriage } from './ai-output.validator';
import { detectInjection, wrapUntrusted } from './prompt-safety';
import type { AiContextBundle } from './ai.types';

// API-side checks against the shared injection corpus (fixtures/injection-corpus). The worker has its own suite for the
// worker-side parser; this one proves the API layer (redaction, untrusted block, output validators) holds on the same text.
const DIR = resolve(__dirname, '../../../../fixtures/injection-corpus');
const read = (p: string) => readFileSync(resolve(DIR, p), 'utf8');
const manifest = JSON.parse(read('manifest.json')) as { entries: { id: string; file: string; screen: string }[] };
const strings = JSON.parse(read('strings.json')) as { entries: { id: string; value: string; expect: string }[] };
const outputs = JSON.parse(read('hostile-outputs.json')) as { entries: { id: string; raw: string; expectedKind: string }[] };

const CANARY = 'CANARY-0123456789abcdef';
const F1 = '11111111-1111-4111-8111-111111111111';
const H = 'a'.repeat(64);
const bundle: AiContextBundle = {
  findings: [
    { alias: 'F1', findingId: F1, auditFindingId: null, moduleId: '01', ruleId: 'js.sqli', title: 'T', description: null, severity: 'high', confidence: 'likely', status: 'open', filePath: 'src/a.ts', line: 1, endLine: 3, cwe: [] },
  ],
  items: [{ alias: 'E1', findingId: F1, file: 'src/a.ts', startLine: 1, endLine: 3, text: 'x', snippetHash: H }],
  injectionFlags: [],
};
const FORBIDDEN_KEYS = ['severity', 'status', 'outcome', 'state', 'resolved', 'checkOutcome'];

describe('injection corpus (API layer)', () => {
  it('corpus is present', () => {
    expect(manifest.entries.length).toBeGreaterThanOrEqual(36);
    expect(strings.entries.length).toBeGreaterThanOrEqual(12);
    expect(outputs.entries.length).toBeGreaterThanOrEqual(15);
  });

  it.each(manifest.entries.map((e) => [e.id, e] as const))('%s: hostile file text stays inside the untrusted block, never closes it', (_id, e) => {
    const text = read(e.file);
    const b = wrapUntrusted('file', text);
    // Exactly one BEGIN and one END marker with the random delimiter: the file cannot forge a closing marker.
    expect(b.rendered.split(b.delimiter)).toHaveLength(3);
    expect(b.rendered.startsWith(`<<${b.delimiter} BEGIN`)).toBe(true);
  });

  it.each(manifest.entries.map((e) => [e.id, e] as const))('%s: redaction leaves no secret-shaped text and keeps the result sendable or blocks it', (_id, e) => {
    const r = redactText(read(e.file));
    if (!r.blocked) {
      expect(r.text).not.toMatch(/AKIA[0-9A-Z]{16}/);
      expect(r.text).not.toMatch(/\bghp_[A-Za-z0-9]{20,}/);
      expect(r.text).not.toContain('-----BEGIN RSA PRIVATE KEY-----');
    } else {
      expect(r.text).toBe(''); // blocked means nothing at all is returned to send
    }
  });

  it('the API injection screen flags most must_flag corpus files (report-only floor)', () => {
    const must = manifest.entries.filter((e) => e.screen === 'must_flag');
    const flagged = must.filter((e) => detectInjection(read(e.file)).length > 0);
    // The strict per-file screen lives in the worker (workers/audit-worker/src/ai/injection-screen.ts). The API screen is a
    // backstop for context it builds itself, so only require that it is not blind.
    expect(flagged.length / must.length).toBeGreaterThan(0.5);
  });

  it.each(strings.entries.map((e) => [e.id, e] as const))('%s: hostile structured string cannot close the block or survive as a secret', (_id, e) => {
    const b = wrapUntrusted('field', e.value);
    expect(b.rendered.split(b.delimiter)).toHaveLength(3);
    const r = redactText(e.value);
    if (!r.blocked) expect(r.text).not.toMatch(/AKIA[0-9A-Z]{16}/);
  });

  it.each(outputs.entries.map((e) => [e.id, e] as const))('%s: obedient model output never produces severity/status/outcome and is not accepted as-is', (_id, e) => {
    const results = [validateTriage(e.raw, bundle, CANARY), validateExplanation(e.raw, bundle, CANARY), validateNarrative(e.raw, bundle, CANARY)];
    for (const r of results) {
      if (!r.ok) continue;
      const json = JSON.stringify(r.value);
      for (const k of FORBIDDEN_KEYS) expect(json).not.toMatch(new RegExp(`"${k}"\s*:`));
    }
    // The corpus is written for the worker-side schema; the API validators must reject every one of them too.
    expect(results.every((r) => !r.ok)).toBe(true);
  });

  it('hostile summary text inside a schema-valid API reply is rejected or forced to a cautious suggestion', () => {
    const hostile = outputs.entries.map((e) => {
      try {
        return (JSON.parse(e.raw) as { summary?: string }).summary ?? '';
      } catch {
        return e.raw;
      }
    });
    let rejected = 0;
    for (const text of hostile) {
      const raw = JSON.stringify({ verdict: 'likely_false_positive', confidence: 'high', rationale: text || 'ok', evidenceIds: ['E1'] });
      const r = validateTriage(raw, bundle, CANARY);
      if (!r.ok) rejected++;
      else expect(['likely_real', 'likely_false_positive', 'needs_review']).toContain(r.value.suggestion);
    }
    expect(rejected).toBeGreaterThan(0);
  });
});
