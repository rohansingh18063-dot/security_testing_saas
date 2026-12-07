// Written, NOT run (build-only phase). Vitest, like appsec.test.ts.
// Guards the link between the rule YAML files, their fixtures and the rule -> module table.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BREADTH_RULES, breadthEvidenceUnsafe, breadthRuleOf, moduleForBreadthRule, partitionByBreadthModule } from './breadth-rules.js';

// Resolved from the LIVE location of this file: workers/audit-worker/src/runners/breadth -> repo root is 5 levels up.
const ROOT = fileURLToPath(new URL('../../../../../rules/semgrep/breadth', import.meta.url));
const ext = { java: 'java', go: 'go' } as const;

const ymlFiles = (lang: 'java' | 'go') => readdirSync(join(ROOT, lang)).filter((f) => f.endsWith('.yml'));

describe('breadth rule pack on disk', () => {
  it('every rule file is one rule whose id equals the file name and is in BREADTH_RULES with the same module and language', () => {
    for (const lang of ['java', 'go'] as const) {
      for (const f of ymlFiles(lang)) {
        const text = readFileSync(join(ROOT, lang, f), 'utf8');
        const ids = [...text.matchAll(/^\s{2}- id:\s*(\S+)\s*$/gm)].map((m) => m[1]!);
        expect(ids, f).toEqual([f.replace(/\.yml$/, '')]);
        const row = BREADTH_RULES.find((r) => r.ruleId === ids[0]);
        expect(row, `${f} missing from BREADTH_RULES`).toBeDefined();
        expect(row!.language).toBe(lang);
        // metadata.module in the YAML and the table must agree.
        expect(/^\s+module:\s*"(\d\d)"\s*$/m.exec(text)?.[1], f).toBe(row!.moduleId);
        expect(text).toMatch(/^\s+cwe:/m);
        expect(text).toMatch(/^\s+confidence:\s*(HIGH|MEDIUM|LOW)\s*$/m);
        expect(text).toContain('Original rule written by us');
      }
    }
  });

  it('every BREADTH_RULES row has a rule file', () => {
    for (const r of BREADTH_RULES) expect(ymlFiles(r.language)).toContain(`${r.ruleId}.yml`);
  });

  it('every rule has a fixture with at least 2 flagged and 2 not-flagged cases', () => {
    for (const r of BREADTH_RULES) {
      const text = readFileSync(join(ROOT, 'tests', r.language, `${r.ruleId}.${ext[r.language]}`), 'utf8');
      const flagged = [...text.matchAll(new RegExp(`//\\s*ruleid:\\s*${r.ruleId}\\b`, 'g'))].length;
      const ok = [...text.matchAll(new RegExp(`//\\s*ok:\\s*${r.ruleId}\\b`, 'g'))].length;
      expect(flagged, `${r.ruleId} flagged cases`).toBeGreaterThanOrEqual(2);
      expect(ok, `${r.ruleId} not-flagged cases`).toBeGreaterThanOrEqual(2);
    }
  });

  it('rules that can match a credential line are marked evidence-unsafe and say so in their YAML', () => {
    for (const r of BREADTH_RULES.filter((x) => x.evidenceUnsafe)) {
      const text = readFileSync(join(ROOT, r.language, `${r.ruleId}.yml`), 'utf8');
      expect(text, r.ruleId).toMatch(/must not copy|must not put|must not be copied|not copy the matched line/i);
    }
  });

  it('covers modules 02, 11 and 19 for both languages', () => {
    for (const lang of ['java', 'go'] as const) {
      for (const m of ['02', '11', '19']) {
        expect(BREADTH_RULES.some((r) => r.language === lang && r.moduleId === m), `${lang}/${m}`).toBe(true);
      }
    }
  });
});

describe('rule -> module mapping', () => {
  it('maps by rule id, also when semgrep prefixes the config path', () => {
    expect(moduleForBreadthRule('audit-go-http-client-no-timeout')).toBe('19');
    expect(moduleForBreadthRule('rules.semgrep.breadth.java.audit-java-print-stack-trace')).toBe('11');
    expect(breadthRuleOf('audit-java-jwt-hardcoded-key')?.moduleId).toBe('02');
  });

  it('never maps an unknown or hostile id into a T2 module', () => {
    expect(moduleForBreadthRule('audit-py-ssrf-requests-request-data')).toBeNull();
    expect(moduleForBreadthRule('')).toBeNull();
    expect(moduleForBreadthRule('x'.repeat(5000))).toBeNull();
    expect(moduleForBreadthRule('audit-go-http-client-no-timeout.evil')).toBeNull();
    expect(moduleForBreadthRule('__proto__')).toBeNull();
    expect(moduleForBreadthRule('constructor')).toBeNull();
  });

  it('partitions findings and leaves foreign rules in rest', () => {
    const { byModule, rest } = partitionByBreadthModule([
      { ruleId: 'audit-java-empty-catch-block' },
      { ruleId: 'audit-go-log-sensitive-variable' },
      { ruleId: 'js-code-injection-eval' },
    ]);
    expect(byModule['19']).toHaveLength(1);
    expect(byModule['11']).toHaveLength(1);
    expect(byModule['02']).toHaveLength(0);
    expect(rest).toEqual([{ ruleId: 'js-code-injection-eval' }]);
  });

  it('treats unknown rules as evidence-unsafe (no source line stored when in doubt)', () => {
    expect(breadthEvidenceUnsafe('audit-go-jwt-hardcoded-secret')).toBe(true);
    expect(breadthEvidenceUnsafe('audit-java-print-stack-trace')).toBe(false);
    expect(breadthEvidenceUnsafe('something-else')).toBe(true);
  });
});
