// Written, NOT run (build-only phase). Jest, same style as ../reports/reports.service.spec.ts.
import { REPORT_LIMITATIONS, buildReportManifest, manifestHashOf, pdfStatementOf, usesForbiddenOutcomeWord } from '@audit/shared';
import type { ReportFinding, ReportManifest } from '@audit/shared';
import { PdfLayoutError, renderReportPdf } from './report-pdf-renderer';
import { serializePdf, PdfPage, textWidth, toPdfAscii, wrapText } from './pdf-writer';

// Obviously fake credentials, assembled at runtime so no scanner flags this file.
const FAKE_AWS = 'AKIA' + 'FAKEFAKEFAKEFAKE';
const FAKE_PAT = 'ghp_' + 'FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE12';
const FAKE_JWT = 'eyJ' + 'fakefakeheader.' + 'fakefakepayload.' + 'fakefakesign';
const HASH = 'ab'.repeat(32);

const base = {
  generatedAt: '2026-01-01T00:10:00.000Z',
  audit: { id: '55555555-5555-4555-8555-555555555555', projectName: 'Demo', contentHash: HASH, profile: 'standard', createdAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:05:00.000Z', status: 'completed' },
  plan: { willRun: [], willNotRun: [] },
  scannerManifest: [],
  scores: null,
  coverage: null,
  findings: [] as ReportFinding[],
  checksNotAssessed: [],
  limitations: [...REPORT_LIMITATIONS],
};

const mod = (moduleId: string, status: string) => ({ moduleId, name: `Module ${moduleId}`, status, reasonCode: status === 'completed' ? null : 'tool_unavailable', reason: status === 'completed' ? null : 'Scanner missing' });

const build = (over: Partial<Parameters<typeof buildReportManifest>[0]> = {}): ReportManifest =>
  buildReportManifest({ ...(base as object), ...(over as object) } as never);

const text = (b: Buffer) => b.toString('latin1');
/** Content of page 1 only: between the first and second page content streams. */
const page1 = (b: Buffer) => {
  const t = text(b);
  const first = t.indexOf('stream\n');
  return t.slice(first, t.indexOf('endstream', first));
};

describe('renderReportPdf', () => {
  it('a PDF with zero assessed modules says nothing was assessed and never reads as clean', () => {
    const m = build({ modules: [mod('01', 'not_assessed'), mod('05', 'error')] });
    expect(pdfStatementOf(m).kind).toBe('nothing_assessed');
    const { bytes, meta } = renderReportPdf(m, manifestHashOf(m));
    const p1 = page1(bytes);
    expect(p1).toContain('NOTHING WAS ASSESSED');
    expect(meta.statementKind).toBe('nothing_assessed');
    expect(meta.assessedModuleCount).toBe(0);
    // The "no issues" sentence needs at least one completed module; here it must be absent everywhere.
    expect(text(bytes)).not.toMatch(/No issues found in assessed scope. See/);
    expect(text(bytes)).toContain('no module completed, so nothing was assessed');
    expect(usesForbiddenOutcomeWord(pdfStatementOf(m).body)).toBe(false);
  });

  it('also holds for an audit with no modules at all', () => {
    const m = build({ modules: [] });
    expect(pdfStatementOf(m).kind).toBe('nothing_assessed');
    expect(text(renderReportPdf(m, manifestHashOf(m)).bytes)).not.toMatch(/No issues found in assessed scope. See/);
  });

  it('partial audits say PARTIAL and list what was not assessed; the banner never uses clean/secure/safe/passed', () => {
    const m = build({ modules: [mod('06', 'completed'), mod('05', 'not_assessed')] });
    const st = pdfStatementOf(m);
    expect(st.kind).toBe('partial');
    expect(usesForbiddenOutcomeWord(st.heading + ' ' + st.body)).toBe(false);
    expect(page1(renderReportPdf(m, manifestHashOf(m)).bytes)).toContain('PARTIAL ASSESSMENT');
  });

  it('only a fully assessed audit with zero findings may say "No issues found in assessed scope"', () => {
    const m = build({ modules: [mod('06', 'completed')] });
    const st = pdfStatementOf(m);
    expect(st.kind).toBe('assessed_scope');
    expect(st.body).toContain('No issues found in assessed scope');
    expect(usesForbiddenOutcomeWord(st.body)).toBe(false);
  });

  it('puts every limitation on page 1', () => {
    const m = build({ modules: [mod('06', 'completed')] });
    const { bytes, meta } = renderReportPdf(m, manifestHashOf(m));
    expect(meta.limitationsOnFirstPage).toBe(true);
    const p1 = page1(bytes);
    expect(p1).toContain('Limitations and assumptions');
    // Each limitation starts on a fresh line ("- " + first words), so its opening words must be on page 1.
    // The last one is the most likely to be pushed off the page.
    for (const l of m.limitations) {
      const opening = toPdfAscii(l).split(' ').slice(0, 3).join(' ').replace(/[\\()]/g, (c) => '\\' + c);
      expect(p1).toContain('- ' + opening);
    }
  });

  it('throws instead of moving limitations off page 1 when they cannot fit', () => {
    const huge = Array.from({ length: 400 }, (_, i) => `Limitation number ${i} ` + 'word '.repeat(40));
    const m = build({ modules: [mod('06', 'completed')], limitations: huge });
    expect(() => renderReportPdf(m, manifestHashOf(m))).toThrow(PdfLayoutError);
  });

  it('no secret value can appear in the bytes, even if it slipped into free text', () => {
    const findings: ReportFinding[] = [
      {
        id: 'f1', moduleId: '01', ruleId: 'r1', title: `Hardcoded ${FAKE_AWS} in config`, severity: 'high', confidence: 'likely', status: null,
        filePath: `src/${FAKE_PAT}/app.js`, line: 3, evidenceMasked: `const k = "${FAKE_AWS}"; // ${FAKE_JWT}`, cwe: [], package: null, detectedAt: base.generatedAt,
      },
      {
        // Module 06: anything that is not the fixed mask is replaced by the mask.
        id: 'f2', moduleId: '06', ruleId: 'aws-access-token', title: 'Secret found', severity: 'critical', confidence: 'likely', status: null,
        filePath: '.env', line: 1, evidenceMasked: FAKE_PAT, cwe: [], package: null, detectedAt: base.generatedAt,
      },
    ];
    const m = build({ modules: [mod('01', 'completed'), mod('06', 'completed')], findings });
    const out = text(renderReportPdf(m, manifestHashOf(m)).bytes);
    for (const secret of [FAKE_AWS, FAKE_PAT, FAKE_JWT, FAKE_JWT.split('.')[1]!]) expect(out).not.toContain(secret);
    expect(out).toContain('************');
  });

  it('keeps hashes and ids readable (they are identifiers, not secrets)', () => {
    const m = build({ modules: [mod('06', 'completed')] });
    const out = text(renderReportPdf(m, manifestHashOf(m)).bytes);
    expect(out).toContain(HASH);
    expect(out).toContain(m.audit.id);
  });

  it('is deterministic: the same manifest gives identical bytes', () => {
    const m = build({ modules: [mod('06', 'completed'), mod('05', 'not_assessed')] });
    const h = manifestHashOf(m);
    expect(renderReportPdf(m, h).bytes.equals(renderReportPdf(m, h).bytes)).toBe(true);
  });

  it('contains nothing that can fetch, run or open anything', () => {
    const m = build({ modules: [mod('06', 'completed')] });
    const out = text(renderReportPdf(m, manifestHashOf(m)).bytes);
    for (const bad of ['/URI', '/JavaScript', '/JS', '/Launch', '/OpenAction', '/AA', '/EmbeddedFile', '/FontFile', '/XObject', '/AcroForm', '/GoToR', 'http://', 'https://']) {
      expect(out).not.toContain(bad);
    }
  });

  it('truncates the findings list honestly past the cap', () => {
    const many: ReportFinding[] = Array.from({ length: 2005 }, (_, i) => ({
      id: `f${i}`, moduleId: '01', ruleId: 'r', title: 't', severity: 'low', confidence: 'potential', status: null,
      filePath: null, line: null, evidenceMasked: null, cwe: [], package: null, detectedAt: base.generatedAt,
    }));
    const m = build({ modules: [mod('01', 'completed')], findings: many });
    const { bytes, meta } = renderReportPdf(m, manifestHashOf(m));
    expect(meta).toMatchObject({ findingsTotal: 2005, findingsListed: 2000, findingsTruncated: true });
    // The renderer wraps long paragraphs over several Tj operators, so join the drawn strings before matching.
    const drawn = [...text(bytes).matchAll(/\(((?:[^()\\]|\\.)*)\) Tj/g)].map((x) => x[1]!.replace(/\\([()\\])/g, '$1')).join(' ');
    expect(drawn).toContain('5 more finding(s) are not drawn here');
  });
});

describe('pdf-writer', () => {
  it('produces a structurally valid file with correct xref offsets', () => {
    const p = new PdfPage();
    p.text(50, 700, 'Hello (world) \\ test', 10, 'regular', [0, 0, 0]);
    const t = text(serializePdf([p], { title: 'T', creationDateIso: '2026-01-01T00:00:00Z' }));
    expect(t.startsWith('%PDF-1.4\n')).toBe(true);
    expect(t.trimEnd().endsWith('%%EOF')).toBe(true);
    const xrefAt = Number(/startxref\n(\d+)/.exec(t)![1]);
    expect(t.slice(xrefAt, xrefAt + 4)).toBe('xref');
    const entries = [...t.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((x) => Number(x[1]));
    entries.forEach((off, i) => expect(t.slice(off).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(t).toContain('(Hello \\(world\\) \\\\ test)');
  });

  it('turns non-ASCII and control characters into ? and wraps long words', () => {
    expect(toPdfAscii('a\u0000b‮cé\td')).toBe('a?b?c? d');
    const lines = wrapText('x'.repeat(400), 9, 'regular', 200);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(textWidth(l, 9, 'regular')).toBeLessThanOrEqual(200);
  });
});
