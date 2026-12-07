import { describe, expect, it } from 'vitest';
import type { NormalizedFinding, ScannerAdapter } from '@audit/shared';
import { gitleaksAdapter, semgrepAdapter, trivyAdapter, getAdapter } from '@audit/scanners';
import { countSecretLooking, normalizeRaw, parseArgs, sortFindings } from './run-normalize.js';

const f = (p: Partial<NormalizedFinding>): NormalizedFinding => ({
  scanner: 'gitleaks',
  scannerVersion: '0',
  ruleId: 'r',
  moduleId: '06',
  title: 'Hard-coded secret: generic',
  severity: 'high',
  confidence: 'likely',
  ...p,
});

const stub = (findings: NormalizedFinding[]): ScannerAdapter => ({
  name: 'stub',
  moduleId: '06',
  parse: () => findings,
});

describe('parseArgs', () => {
  it('requires all four options', () => {
    expect(() => parseArgs(['--scanner', 'gitleaks'])).toThrow();
    expect(parseArgs(['--scanner', 'gitleaks', '--raw', 'a', '--root', 'b', '--out', 'c'])).toEqual({
      scanner: 'gitleaks',
      raw: 'a',
      root: 'b',
      out: 'c',
    });
  });
  it('rejects unknown flags', () => {
    expect(() => parseArgs(['--nope'])).toThrow();
  });
});

describe('sortFindings', () => {
  it('orders by file, line, rule', () => {
    const out = sortFindings([
      f({ file: 'b.js', line: 1 }),
      f({ file: 'a.js', line: 9 }),
      f({ file: 'a.js', line: 2 }),
    ]);
    expect(out.map((x) => `${x.file}:${x.line}`)).toEqual(['a.js:2', 'a.js:9', 'b.js:1']);
  });
});

describe('trivy path', () => {
  // Hand-written, illustrative Trivy JSON (field names as the adapter reads them; not real advisory data).
  const trivyRaw = JSON.stringify({
    Results: [
      {
        Target: 'package-lock.json',
        Class: 'lang-pkgs',
        Type: 'npm',
        Vulnerabilities: [
          {
            VulnerabilityID: 'CVE-0000-0002',
            PkgName: 'zeta-lib',
            InstalledVersion: '1.0.0',
            FixedVersion: '1.0.1',
            Severity: 'HIGH',
            Title: 'Fake advisory B',
            Description: 'Illustrative text only.',
          },
          {
            VulnerabilityID: 'CVE-0000-0001',
            PkgName: 'alpha-lib',
            InstalledVersion: '2.0.0',
            Severity: 'LOW',
            Title: 'Fake advisory A',
          },
        ],
      },
    ],
  });

  it('is registered as a scanner', () => {
    expect(getAdapter('trivy')).toBe(trivyAdapter);
  });

  it('normalizes, strips raw, and orders deterministically', () => {
    const r = normalizeRaw(trivyRaw, '/scan', trivyAdapter);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.findings.map((x) => x.ruleId)).toEqual(['CVE-0000-0001', 'CVE-0000-0002']);
      expect(r.findings.every((x) => x.moduleId === '05' && x.raw === undefined)).toBe(true);
      expect(r.findings[0]!.package?.name).toBe('alpha-lib');
    }
  });

  it('returns no findings for empty or malformed output without throwing', () => {
    // Empty output and a Results-less object are "no findings"; non-JSON / non-object output is a
    // deliberate adapter error (the caller reports a scan failure instead of a false "clean").
    for (const raw of ['', '{}']) {
      expect(normalizeRaw(raw, '/scan', trivyAdapter)).toEqual({ ok: true, findings: [] });
    }
    for (const raw of ['null', 'not json']) {
      expect(() => normalizeRaw(raw, '/scan', trivyAdapter)).toThrow(/trivy/);
    }
  });

  it('breaks ties by package name then installed version', () => {
    const base = { file: 'package-lock.json', ruleId: 'CVE-0000-0009', moduleId: '05' as const };
    const out = sortFindings([
      f({ ...base, title: 't', package: { ecosystem: 'npm', name: 'b', installedVersion: '1.0.0' } }),
      f({ ...base, title: 't', package: { ecosystem: 'npm', name: 'a', installedVersion: '2.0.0' } }),
      f({ ...base, title: 't', package: { ecosystem: 'npm', name: 'a', installedVersion: '1.0.0' } }),
    ]);
    expect(out.map((x) => `${x.package?.name}@${x.package?.installedVersion}`)).toEqual([
      'a@1.0.0',
      'a@2.0.0',
      'b@1.0.0',
    ]);
  });
});

describe('semgrep path', () => {
  // Hand-written, illustrative semgrep JSON (field names as the adapter reads them).
  const semgrepRaw = JSON.stringify({
    version: '0.0.0-test',
    results: [
      {
        check_id: 'rules.js.example-b',
        path: '/scan/src/b.js',
        start: { line: 5 },
        end: { line: 5 },
        extra: { message: 'Illustrative.', severity: 'ERROR', lines: 'eval(x)', metadata: { cwe: ['CWE-95'], confidence: 'HIGH' } },
      },
      {
        check_id: 'rules.js.example-a',
        path: '/scan/src/a.js',
        start: { line: 2 },
        end: { line: 2 },
        extra: { severity: 'WARNING', lines: 'requires login' },
      },
    ],
  });

  it('is registered as a scanner', () => {
    expect(getAdapter('semgrep')).toBe(semgrepAdapter);
  });

  it('normalizes module 01 findings, strips raw, and orders by file', () => {
    const r = normalizeRaw(semgrepRaw, '/scan', semgrepAdapter);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.findings.map((x) => x.file)).toEqual(['src/a.js', 'src/b.js']);
      expect(r.findings.every((x) => x.moduleId === '01' && x.raw === undefined)).toBe(true);
      expect(r.findings[1]!.cwe).toEqual(['CWE-95']);
    }
  });

  it('refuses a finding whose snippet looks like a secret, reporting counts only', () => {
    const leaky = JSON.stringify({
      results: [
        { check_id: 'rules.js.x', path: '/scan/a.js', start: { line: 1 }, extra: { severity: 'ERROR', lines: 'k = "ghp_' + 'a1'.repeat(15) + '"' } },
      ],
    });
    const r = normalizeRaw(leaky, '/scan', semgrepAdapter);
    expect(r).toEqual({ ok: false, reason: 'secret_like_content', offending: 1, total: 1 });
  });
});

describe('normalizeRaw', () => {
  it('returns [] for empty and null gitleaks output', () => {
    for (const raw of ['', 'null', '[]']) {
      const r = normalizeRaw(raw, '/scan', gitleaksAdapter);
      expect(r).toEqual({ ok: true, findings: [] });
    }
  });

  it('never carries Secret/Match values through and strips raw', () => {
    // Obviously fake value; the adapter must ignore it entirely.
    const fake = 'FAKE_VALUE_NOT_A_REAL_SECRET_0000';
    const raw = JSON.stringify([
      { RuleID: 'generic-api-key', File: '/scan/src/a.js', StartLine: 3, EndLine: 3, Secret: fake, Match: fake },
    ]);
    const r = normalizeRaw(raw, '/scan', gitleaksAdapter);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.findings).toHaveLength(1);
      expect(r.findings[0]!.file).toBe('src/a.js');
      expect(r.findings[0]!.raw).toBeUndefined();
      expect(JSON.stringify(r.findings)).not.toContain(fake);
    }
  });

  it('refuses when any string field looks like a secret, reporting counts only', () => {
    const leaky = f({ title: 'AKIA' + 'FAKEFAKEFAKEFAKE' }); // fake AWS-key-shaped text
    const r = normalizeRaw('[]', '/scan', stub([f({}), leaky]));
    expect(r).toEqual({ ok: false, reason: 'secret_like_content', offending: 1, total: 2 });
    expect(JSON.stringify(r)).not.toContain('AKIA');
  });

  it('also checks nested raw fields', () => {
    const leaky = f({ raw: { nested: { v: 'ghp_' + 'a1'.repeat(15) } } });
    expect(countSecretLooking([leaky])).toBe(1);
  });
});
