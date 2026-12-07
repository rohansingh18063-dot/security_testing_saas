import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_CONFIG_FINDINGS, trivyConfigAdapter } from './config-adapter.js';

const rawText = readFileSync(
  fileURLToPath(new URL('../samples/raw-config-output.json', import.meta.url)),
  'utf8',
);
const ctx = { targetRoot: '/scan' };

describe('trivyConfigAdapter', () => {
  const out = trivyConfigAdapter.parse(rawText, ctx);

  it('emits one finding per misconfiguration and none for null lists', () => {
    expect(out).toHaveLength(3);
  });

  it('maps core fields for module 13 with likely confidence and empty cwe', () => {
    const f = out.find((x) => x.ruleId === 'AVD-DS-0002')!;
    expect(f).toMatchObject({
      scanner: 'trivy-config',
      moduleId: '13',
      severity: 'high',
      confidence: 'likely',
      file: 'Dockerfile',
      line: 1,
      endLine: 12,
      cwe: [],
      title: "Image user should not be 'root'",
    });
    expect(f.description).toContain("Add 'USER <non root user name>'");
  });

  it('treats line 0 as no line', () => {
    const f = out.find((x) => x.ruleId === 'AVD-DS-0026')!;
    expect(f.line).toBeUndefined();
    expect(f.severity).toBe('low');
  });

  it('sorts deterministically by severity, file, line', () => {
    expect(out.map((f) => f.ruleId)).toEqual(['AVD-DS-0002', 'AVD-KSV-0017', 'AVD-DS-0026']);
    expect(trivyConfigAdapter.parse(JSON.parse(rawText), ctx)).toEqual(out);
  });

  it('never throws on malformed input', () => {
    const bad = ['', 'not json', '[]', 'null', '{}', '{"Results":5}', '{"Results":[null,1,{"Misconfigurations":[null,{}]}]}'];
    for (const b of bad) {
      expect(trivyConfigAdapter.parse(b, ctx)).toEqual([]);
    }
  });

  it('skips passed checks, truncates long titles and maps UNKNOWN to info', () => {
    const doc = {
      Results: [
        {
          Target: '/scan/a/Dockerfile',
          Misconfigurations: [
            { ID: 'X1', Status: 'PASS', Title: 'ok', Severity: 'LOW' },
            { ID: 'X2', Title: 'T'.repeat(500), Severity: 'UNKNOWN' },
          ],
        },
      ],
    };
    const r = trivyConfigAdapter.parse(doc, ctx);
    expect(r).toHaveLength(1);
    expect(r[0]!.title.length).toBeLessThanOrEqual(200);
    expect(r[0]!.severity).toBe('info');
    expect(r[0]!.file).toBe('a/Dockerfile');
  });

  it('caps the number of findings', () => {
    const many = Array.from({ length: MAX_CONFIG_FINDINGS + 50 }, (_, i) => ({ ID: `R${i}`, Severity: 'LOW' }));
    const r = trivyConfigAdapter.parse({ Results: [{ Target: 'x', Misconfigurations: many }] }, ctx);
    expect(r).toHaveLength(MAX_CONFIG_FINDINGS);
  });
});
