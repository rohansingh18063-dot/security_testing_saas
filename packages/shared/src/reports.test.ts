import { describe, expect, it } from 'vitest';
import {
  REPORT_LIMITATIONS,
  RequiredSectionError,
  buildReportManifest,
  canonicalJson,
  csvEscapeCell,
  manifestHashOf,
  renderReportCsv,
  renderReportHtml,
  renderReportJson,
  reportSha256Hex,
  type BuildReportInput,
  type ReportFinding,
} from './reports.js';
import { MASK_FIXED } from './mask.js';
import type { AuditPlan } from './audit-plan.js';

const PLAN: AuditPlan = {
  profile: 'standard',
  willRun: [{ moduleId: '06', name: 'Secrets', tier: 'T1', mode: 'A', estimatedSeconds: 10 }],
  willNotRun: [
    { moduleId: '01', name: 'Application security', reasonCode: 'not_implemented', reason: 'Not available in this build.' },
  ],
  estimate: { seconds: 10, aiCost: null, note: 'estimate' },
  dataPolicy: { llm: 'disabled', description: 'No AI is used.' },
  stack: null,
  warnings: [],
};

const FINDING: ReportFinding = {
  id: '00000000-0000-4000-8000-000000000001',
  moduleId: '05',
  ruleId: 'CVE-2024-0001',
  title: 'Example vulnerable package',
  severity: 'high',
  confidence: 'confirmed',
  status: 'open',
  filePath: 'package-lock.json',
  line: null,
  evidenceMasked: null,
  cwe: ['CWE-79'],
  package: { ecosystem: 'npm', name: 'example', installedVersion: '1.0.0', fixedVersion: '1.0.1' },
  detectedAt: '2026-01-01T00:00:00.000Z',
};

function input(over: Partial<BuildReportInput> = {}): BuildReportInput {
  return {
    generatedAt: '2026-01-02T00:00:00.000Z',
    audit: {
      id: '00000000-0000-4000-8000-0000000000aa',
      projectName: 'demo-project',
      contentHash: 'abc123',
      profile: 'standard',
      createdAt: '2026-01-01T00:00:00.000Z',
      finishedAt: '2026-01-01T00:05:00.000Z',
      status: 'completed',
    },
    plan: PLAN,
    modules: [
      { moduleId: '06', name: 'Secrets', status: 'completed', reasonCode: null, reason: null },
      { moduleId: '05', name: 'Dependencies', status: 'error', reasonCode: 'scanner_error', reason: 'Scanner crashed.' },
      { moduleId: '13', name: 'Infrastructure', status: 'not_applicable', reasonCode: 'no_files', reason: 'No infra files.' },
    ],
    scannerManifest: [{ scanner: 'gitleaks', version: '8.0.0', moduleId: '06' }],
    scores: null,
    coverage: { overall: 0.5, partial: true },
    findings: [FINDING],
    limitations: REPORT_LIMITATIONS,
    ...over,
  };
}

describe('required sections', () => {
  it('REPORT_LIMITATIONS is non-empty and states it is not a certification', () => {
    expect(REPORT_LIMITATIONS.length).toBeGreaterThan(0);
    expect(REPORT_LIMITATIONS.join(' ')).toMatch(/not a certification/i);
    expect(REPORT_LIMITATIONS.join(' ')).toMatch(/git history/i);
  });
  it('throws without limitations (empty or blank)', () => {
    expect(() => buildReportManifest(input({ limitations: [] }))).toThrow(RequiredSectionError);
    expect(() => buildReportManifest(input({ limitations: ['  '] }))).toThrow(RequiredSectionError);
  });
  it('modulesNotAssessed is always present, even when empty', () => {
    const m = buildReportManifest(
      input({
        plan: { ...PLAN, willNotRun: [] },
        modules: [{ moduleId: '06', name: 'Secrets', status: 'completed', reasonCode: null, reason: null }],
      }),
    );
    expect(m.modulesNotAssessed).toEqual([]);
    expect(Array.isArray(m.modulesNotAssessed)).toBe(true);
  });
  it('lists errored modules and plan-skipped modules, but not not_applicable ones', () => {
    const m = buildReportManifest(input());
    const ids = m.modulesNotAssessed.map((x) => x.moduleId);
    expect(ids).toEqual(['01', '05']);
    expect(ids).not.toContain('13');
    expect(ids).not.toContain('06');
  });
  it('checksNotAssessed is always present, hashed, sorted and rendered in HTML, JSON and CSV', () => {
    const empty = buildReportManifest(input());
    expect(empty.checksNotAssessed).toEqual([]);
    const emptyHtml = renderReportHtml(empty);
    expect(emptyHtml).toContain('Checks not assessed');
    expect(emptyHtml).toContain('<p>None</p>');
    const gap = {
      moduleId: '06',
      checkId: 'secrets_in_git_history',
      name: 'Secrets in git history',
      reasonCode: 'no_git_history',
      reason: 'ZIP uploads <b>have</b> no history',
    };
    const m = buildReportManifest(input({ checksNotAssessed: [gap] }));
    expect(m.checksNotAssessed).toEqual([gap]);
    expect(manifestHashOf(m)).not.toBe(manifestHashOf(empty));
    const html = renderReportHtml(m);
    expect(html).toContain('Secrets in git history');
    expect(html).toContain('ZIP uploads &lt;b&gt;have&lt;/b&gt; no history');
    expect(html).not.toContain('<b>have</b>');
    expect(JSON.parse(renderReportJson(m)).checksNotAssessed[0].checkId).toBe('secrets_in_git_history');
    const csv = renderReportCsv(m);
    expect(csv).toContain('check_not_assessed,06,secrets_in_git_history,Secrets in git history');
  });
  it('renders both required sections in HTML and rows in CSV', () => {
    const m = buildReportManifest(input());
    const html = renderReportHtml(m);
    expect(html).toContain('Modules not assessed');
    expect(html).toContain('Limitations and assumptions');
    const csv = renderReportCsv(m);
    expect(csv).toContain('module_not_assessed');
    expect(csv).toContain('limitation');
  });
});

describe('HTML escaping', () => {
  it('escapes script tags and attribute injection in titles, paths and project name', () => {
    const evil = '<script>alert(1)</script>"><img src=x onerror=alert(2)>';
    const m = buildReportManifest(
      input({
        audit: { ...input().audit, projectName: evil },
        findings: [{ ...FINDING, title: evil, filePath: evil, ruleId: evil }],
        modules: [{ moduleId: '06', name: evil, status: 'error', reasonCode: evil, reason: evil }],
      }),
    );
    const html = renderReportHtml(m);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toMatch(/<script/i);
  });
  it('contains no script element at all', () => {
    expect(renderReportHtml(buildReportManifest(input()))).not.toMatch(/<script/i);
  });
});

describe('CSV', () => {
  it('prefixes formula-looking cells with an apostrophe', () => {
    for (const c of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tx', '\rx']) {
      expect(csvEscapeCell(c).replace(/^"/, '').startsWith("'")).toBe(true);
    }
    expect(csvEscapeCell('plain')).toBe('plain');
  });
  it('quotes commas, quotes and newlines per RFC 4180', () => {
    expect(csvEscapeCell('a,b')).toBe('"a,b"');
    expect(csvEscapeCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscapeCell('a\nb')).toBe('"a\nb"');
  });
  it('does not prefix finite numbers', () => {
    expect(csvEscapeCell(-5)).toBe('-5');
  });
  it('neutralises a formula in a finding title end to end', () => {
    const csv = renderReportCsv(buildReportManifest(input({ findings: [{ ...FINDING, title: '=HYPERLINK("http://x")' }] })));
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
  });
});

describe('manifest hash', () => {
  it('sha256 matches the standard test vector', () => {
    expect(reportSha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(reportSha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
  it('is stable under key reordering', () => {
    const m = buildReportManifest(input());
    const rev = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(rev)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, rev(x)]))
          : v;
    const reordered = rev(m) as typeof m;
    expect(Object.keys(reordered)).not.toEqual(Object.keys(m));
    expect(manifestHashOf(reordered)).toBe(manifestHashOf(m));
    expect(canonicalJson({ b: 1, a: { d: 1, c: 2 } })).toBe('{"a":{"c":2,"d":1},"b":1}');
  });
  it('is stable regardless of input finding order', () => {
    const f2 = { ...FINDING, id: '00000000-0000-4000-8000-000000000002', severity: 'low' as const };
    const a = buildReportManifest(input({ findings: [FINDING, f2] }));
    const b = buildReportManifest(input({ findings: [f2, FINDING] }));
    expect(manifestHashOf(a)).toBe(manifestHashOf(b));
  });
  it('changes when a finding changes', () => {
    const a = buildReportManifest(input());
    const b = buildReportManifest(input({ findings: [{ ...FINDING, severity: 'critical' }] }));
    expect(manifestHashOf(a)).not.toBe(manifestHashOf(b));
  });
  it('JSON rendering round-trips to the same hash', () => {
    const m = buildReportManifest(input());
    expect(manifestHashOf(JSON.parse(renderReportJson(m)))).toBe(manifestHashOf(m));
  });
});

describe('wording and masking', () => {
  it('never uses the word "secure" in any rendering of a clean report', () => {
    const m = buildReportManifest(input({ findings: [] }));
    for (const text of [renderReportHtml(m), renderReportCsv(m), renderReportJson(m), REPORT_LIMITATIONS.join(' ')]) {
      expect(text).not.toMatch(/secure/i);
    }
  });
  it('says "no issues found in assessed scope" for an empty findings list', () => {
    expect(renderReportHtml(buildReportManifest(input({ findings: [] })))).toContain('No issues found in assessed scope');
  });
  it('forces module 06 evidence to the fixed mask', () => {
    const leaked = 'ghp_' + 'a1'.repeat(18);
    const m = buildReportManifest(input({ findings: [{ ...FINDING, moduleId: '06', evidenceMasked: leaked }] }));
    expect(m.findings[0]!.evidenceMasked).toBe(MASK_FIXED);
    expect(JSON.stringify(m)).not.toContain(leaked);
  });
  it('keeps a valid mask and scrubs credential-looking evidence in other modules', () => {
    const okMask = 'AKIA' + MASK_FIXED;
    const a = buildReportManifest(input({ findings: [{ ...FINDING, moduleId: '06', evidenceMasked: okMask }] }));
    expect(a.findings[0]!.evidenceMasked).toBe(okMask);
    const leaked = 'token=ghp_' + 'b2'.repeat(18);
    const b = buildReportManifest(input({ findings: [{ ...FINDING, moduleId: '01', evidenceMasked: leaked }] }));
    expect(b.findings[0]!.evidenceMasked).not.toContain('ghp_');
  });
  it('drops unknown properties on findings (no raw scanner output)', () => {
    const f = { ...FINDING, raw: { secret: 'x' } } as unknown as ReportFinding;
    const m = buildReportManifest(input({ findings: [f] }));
    expect(JSON.stringify(m)).not.toContain('"raw"');
  });
});
