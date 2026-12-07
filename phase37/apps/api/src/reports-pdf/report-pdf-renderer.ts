import { MASK_FIXED, PDF_MAX_FINDINGS, PDF_RENDERER_ID, PDF_RENDERER_VERSION, isMaskedSnippet, pdfStatementOf, scrubText } from '@audit/shared';
import type { PdfRenderMeta, PdfStatement, ReportFinding, ReportManifest } from '@audit/shared';
import { MARGIN, PAGE_H, PAGE_W, PdfPage, serializePdf, textWidth, toPdfAscii, wrapText } from './pdf-writer';
import type { Font, Rgb } from './pdf-writer';

/**
 * Renders a ReportManifest (the same object HTML/JSON/CSV are rendered from) to PDF bytes. Pure and deterministic:
 * no clock, no randomness, no I/O. The caller supplies the manifest hash for the footer.
 *
 * Page 1 layout (fixed order, tested): title, banner (scope statement), FULL limitations box, audit facts.
 * If the limitations cannot fit on page 1 at any of the tried font sizes the renderer throws; it never silently
 * moves them to page 2.
 *
 * Masking: the manifest is already masked by buildReportManifest. This renderer does not trust that: every dynamic
 * string goes through scrubText again (idempotent on masked text), module 06 evidence must be the fixed mask, and
 * paths are scrubbed per segment so '/' does not glue a path into one long "token".
 */

export class PdfLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfLayoutError';
  }
}

const INK: Rgb = [0.12, 0.14, 0.18];
const MUTED: Rgb = [0.42, 0.45, 0.5];
// Light pastel fills only (product rule: no dark fills).
const FILL_NOTHING: Rgb = [1, 0.91, 0.91];
const FILL_PARTIAL: Rgb = [1, 0.96, 0.84];
const FILL_SCOPE: Rgb = [0.9, 0.95, 1];
const FILL_NOTE: Rgb = [0.95, 0.96, 0.97];
const BORDER: Rgb = [0.78, 0.8, 0.84];
const SEV_FILL: Record<string, Rgb> = {
  critical: [0.99, 0.86, 0.86],
  high: [0.99, 0.92, 0.83],
  medium: [0.99, 0.96, 0.8],
  low: [0.89, 0.94, 0.99],
  info: [0.93, 0.94, 0.95],
};

const FOOTER_H = 28;
const BODY = 9;
const LEADING = 1.35;

const HASH_RE = /^[0-9a-f]{64}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const READINESS: Record<string, string> = {
  not_ready: 'Not ready: blocking findings or failed mandatory checks',
  conditionally_ready: 'Conditionally ready: review the open items and the modules not assessed',
  ready_assessed_scope: 'No blocking issues found in assessed scope',
};

/** Free text: scrub secrets, then reduce to printable ASCII. */
const clean = (v: unknown): string => toPdfAscii(scrubText(String(v ?? '')));
/** Hashes and UUIDs are long mixed runs scrubText would mask; they are identifiers, so pass exact matches through. */
const ident = (v: unknown): string => {
  const s = String(v ?? '');
  return HASH_RE.test(s) || UUID_RE.test(s) ? s : clean(s);
};
const pathText = (v: unknown): string =>
  String(v ?? '')
    .split(/([\\/])/)
    .map((seg) => (seg === '/' || seg === '\\' ? seg : clean(seg)))
    .join('');
const pct = (n: number): string => `${Math.round(n * 100)}%`;

interface Line {
  text: string;
  font: Font;
  size: number;
  indent: number;
}

class Flow {
  readonly pages: PdfPage[] = [new PdfPage()];
  y = PAGE_H - MARGIN;

  get page(): PdfPage {
    return this.pages[this.pages.length - 1]!;
  }
  get pageIndex(): number {
    return this.pages.length - 1;
  }
  get width(): number {
    return PAGE_W - 2 * MARGIN;
  }
  private newPage(): void {
    this.pages.push(new PdfPage());
    this.y = PAGE_H - MARGIN;
  }
  ensure(h: number): void {
    if (this.y - h < MARGIN + FOOTER_H) this.newPage();
  }
  gap(h: number): void {
    this.y -= h;
  }

  wrap(text: string, size: number, font: Font, indent: number): Line[] {
    return wrapText(text, size, font, this.width - indent).map((t) => ({ text: t, font, size, indent }));
  }

  /** Free-flowing paragraph (may break across pages between lines). */
  para(text: string, o: { size?: number; font?: Font; color?: Rgb; indent?: number; after?: number } = {}): void {
    const size = o.size ?? BODY;
    const font = o.font ?? 'regular';
    const indent = o.indent ?? 0;
    for (const l of this.wrap(text, size, font, indent)) {
      this.ensure(size * LEADING);
      this.y -= size * LEADING;
      this.page.text(MARGIN + indent, this.y, l.text, size, font, o.color ?? INK);
    }
    this.y -= o.after ?? 2;
  }

  heading(text: string): void {
    this.ensure(40); // keep a heading with at least a couple of lines after it
    this.y -= 8;
    this.para(text, { size: 12, font: 'bold', after: 3 });
  }

  /** Filled, bordered box that is never split across pages. Returns the page index it was drawn on. */
  box(lines: Line[], fill: Rgb, pad = 7): number {
    const h = lines.reduce((s, l) => s + l.size * LEADING, 0) + 2 * pad;
    this.ensure(h);
    const top = this.y;
    this.page.fillRect(MARGIN, top - h, this.width, h, fill);
    this.page.strokeRect(MARGIN, top - h, this.width, h, BORDER);
    let y = top - pad;
    for (const l of lines) {
      y -= l.size * LEADING;
      this.page.text(MARGIN + pad + l.indent, y, l.text, l.size, l.font, INK);
    }
    this.y = top - h - 6;
    return this.pageIndex;
  }
}

function bulletLines(flow: Flow, items: string[], size: number): Line[] {
  const out: Line[] = [];
  for (const it of items) {
    const ls = wrapText(clean(it), size, 'regular', flow.width - 14 - 14);
    ls.forEach((t, i) => out.push({ text: (i === 0 ? '- ' : '  ') + t, font: 'regular', size, indent: 0 }));
  }
  return out;
}

function evidenceText(f: ReportFinding): string {
  if (f.evidenceMasked === null || f.evidenceMasked === undefined) return '';
  // Module 06 evidence may only ever be the fixed mask.
  if (f.moduleId === '06') return isMaskedSnippet(f.evidenceMasked) ? f.evidenceMasked : MASK_FIXED;
  return clean(f.evidenceMasked);
}

function renderOnce(manifest: ReportManifest, manifestHash: string, limitSize: number): { pages: PdfPage[]; meta: PdfRenderMeta; stmt: PdfStatement } {
  const flow = new Flow();
  const a = manifest.audit;
  const stmt = pdfStatementOf(manifest);

  // ---- Page 1: title, banner, limitations, audit facts -------------------------------------------------------
  flow.para(`${clean(a.projectName)} - audit report`, { size: 17, font: 'bold', after: 3 });
  flow.para(
    'What is this document? A point-in-time summary of what the automated checks found in the scope they assessed. ' +
      'It is not a certification, and it is made from the same data as the HTML, JSON and CSV reports.',
    { size: 8.5, color: MUTED, after: 6 },
  );

  const bannerFill = stmt.kind === 'nothing_assessed' ? FILL_NOTHING : stmt.kind === 'partial' ? FILL_PARTIAL : FILL_SCOPE;
  flow.box(
    [
      { text: stmt.heading, font: 'bold', size: 12, indent: 0 },
      ...flow.wrap(stmt.body, 9.5, 'regular', 14),
    ],
    bannerFill,
  );

  const limLines: Line[] = [
    { text: 'Limitations and assumptions (read before using this report)', font: 'bold', size: 11, indent: 0 },
    ...bulletLines(flow, manifest.limitations, limitSize),
  ];
  const limPage = flow.box(limLines, FILL_NOTE);
  if (limPage !== 0) throw new PdfLayoutError('limitations did not fit on page 1');

  flow.heading('Audit');
  const facts: [string, string][] = [
    ['Audit id', ident(a.id)],
    ['Code version hash', a.contentHash ? ident(a.contentHash) : 'not available'],
    ['Profile', clean(a.profile)],
    ['Status', clean(a.status)],
    ['Started', clean(a.createdAt)],
    ['Finished', a.finishedAt ? clean(a.finishedAt) : 'not available'],
    ['Report generated', clean(manifest.generatedAt)],
    ['Report format version', clean(manifest.reportVersion)],
  ];
  for (const [k, v] of facts) flow.para(`${k}: ${v}`, { after: 0 });

  // ---- Summary ------------------------------------------------------------------------------------------------
  flow.heading('Summary');
  if (manifest.scores) {
    const s = manifest.scores;
    flow.para(`${READINESS[s.readiness] ?? clean(s.readiness)}.`);
    flow.para(
      `Overall score: ${s.overall.score === null ? 'not shown (not enough coverage)' : clean(s.overall.score)} ` +
        `(cap ${clean(s.overall.cap)} from coverage ${pct(s.overall.coverage)}${s.overall.partial ? ', partial: mandatory checks were not assessed' : ''}). ` +
        `Score formula version ${clean(s.formulaVersion)}.`,
    );
    for (const m of s.modules) {
      flow.para(
        `Module ${clean(m.moduleId)}: ${m.score === null ? 'score not shown (not enough coverage)' : 'score ' + clean(m.score)}, coverage ${pct(m.coverage)}${m.partial ? ', partial' : ''}`,
        { indent: 10, after: 0 },
      );
    }
  } else {
    flow.para('No score was calculated for this audit.');
  }
  if (manifest.coverage) flow.para(`Overall coverage ${pct(manifest.coverage.overall)}${manifest.coverage.partial ? ' (partial)' : ''}.`);

  // ---- Modules ------------------------------------------------------------------------------------------------
  flow.heading('Modules');
  for (const m of manifest.modules) {
    flow.para(`${clean(m.moduleId)}  ${clean(m.name)}: ${clean(m.status)}`, { font: 'bold', after: 0 });
    if (m.reason) flow.para(clean(m.reason), { indent: 14, color: MUTED, after: 0 });
  }

  // ---- Findings -----------------------------------------------------------------------------------------------
  const total = manifest.findings.length;
  const listed = Math.min(total, PDF_MAX_FINDINGS);
  flow.heading(`Findings (${total})`);
  if (total === 0) {
    // Same rule as the HTML report: the "no issues" sentence needs at least one completed module.
    flow.para(
      stmt.completedModules > 0
        ? 'No issues found in assessed scope. See "Modules not assessed" for what was not covered.'
        : 'No findings were recorded, but no module completed, so nothing was assessed. See "Modules not assessed".',
    );
  }
  for (const f of manifest.findings.slice(0, listed)) {
    const loc = f.filePath ? `${pathText(f.filePath)}${f.line !== null ? ':' + f.line : ''}` : '';
    const lines: Line[] = [
      ...flow.wrap(`[${clean(f.severity).toUpperCase()} | ${clean(f.confidence)} confidence] ${clean(f.title)}`, BODY, 'bold', 14),
      ...flow.wrap(`Module ${clean(f.moduleId)}  Rule ${clean(f.ruleId)}${f.cwe.length ? '  ' + f.cwe.map(clean).join(' ') : ''}`, 8, 'regular', 14),
    ];
    if (loc) lines.push(...flow.wrap(`Location: ${loc}`, 8, 'regular', 14));
    if (f.package) {
      lines.push(
        ...flow.wrap(
          `Package: ${clean(f.package.ecosystem)}/${clean(f.package.name)} ${clean(f.package.installedVersion ?? '')}${f.package.fixedVersion ? ' (fixed in ' + clean(f.package.fixedVersion) + ')' : ''}`,
          8,
          'regular',
          14,
        ),
      );
    }
    const ev = evidenceText(f);
    if (ev) lines.push(...flow.wrap(`Evidence (masked): ${ev}`, 8, 'regular', 14));
    flow.box(lines, SEV_FILL[f.severity] ?? SEV_FILL.info!, 5);
  }
  if (listed < total) {
    flow.para(
      `${total - listed} more finding(s) are not drawn here to keep the PDF a readable size. They are in the CSV and JSON reports of the same audit.`,
      { font: 'bold' },
    );
  }

  // ---- Not assessed -------------------------------------------------------------------------------------------
  flow.heading('Modules not assessed');
  if (manifest.modulesNotAssessed.length === 0) {
    flow.para('Every module in the plan finished or was not applicable.');
  }
  for (const m of manifest.modulesNotAssessed) {
    flow.para(`${clean(m.moduleId)}  ${clean(m.name)} (${clean(m.reasonCode)})`, { font: 'bold', after: 0 });
    flow.para(clean(m.reason), { indent: 14, after: 1 });
  }
  flow.para('Checks not assessed', { font: 'bold', after: 1 });
  if (manifest.checksNotAssessed.length === 0) flow.para('None');
  for (const k of manifest.checksNotAssessed) {
    const why = [k.reasonCode, k.reason].filter((x) => x).map(clean).join(': ');
    flow.para(`- ${clean(k.moduleId)} / ${clean(k.name)}${why ? ' (' + why + ')' : ''}`, { indent: 6, after: 0 });
  }

  // ---- Scanners -----------------------------------------------------------------------------------------------
  flow.heading('Scanners and versions');
  if (manifest.scannerManifest.length === 0) flow.para('No scanner ran for this audit.');
  for (const s of manifest.scannerManifest) {
    flow.para(`Module ${clean(s.moduleId)}: ${clean(s.scanner)} ${clean(s.version)}`, { after: 0 });
  }

  // ---- Footers (need the final page count) --------------------------------------------------------------------
  const n = flow.pages.length;
  const hashShort = HASH_RE.test(manifestHash) ? manifestHash.slice(0, 16) : 'unavailable';
  flow.pages.forEach((p, i) => {
    p.line(MARGIN, MARGIN + FOOTER_H - 8, PAGE_W - MARGIN, MARGIN + FOOTER_H - 8, BORDER);
    const left = 'Audit report. Not a certification. Only the assessed scope is covered.';
    p.text(MARGIN, MARGIN + 8, left, 7.5, 'regular', MUTED);
    const right = `Manifest ${hashShort}  Page ${i + 1} of ${n}`;
    p.text(PAGE_W - MARGIN - textWidth(right, 7.5, 'regular'), MARGIN + 8, right, 7.5, 'regular', MUTED);
  });

  return {
    pages: flow.pages,
    stmt,
    meta: {
      renderer: PDF_RENDERER_ID,
      rendererVersion: PDF_RENDERER_VERSION,
      pageCount: n,
      statementKind: stmt.kind,
      assessedModuleCount: stmt.completedModules,
      notAssessedModuleCount: stmt.notAssessedModules,
      findingsTotal: total,
      findingsListed: listed,
      findingsTruncated: listed < total,
      limitationsOnFirstPage: true,
      maskingApplied: true,
    },
  };
}

export interface RenderedPdf {
  bytes: Buffer;
  meta: PdfRenderMeta;
}

/** Throws PdfLayoutError when the limitations cannot be put on page 1 even at the smallest font size. */
export function renderReportPdf(manifest: ReportManifest, manifestHash: string): RenderedPdf {
  let lastErr: unknown;
  for (const size of [BODY, 8, 7.5, 7]) {
    try {
      const { pages, meta } = renderOnce(manifest, manifestHash, size);
      const bytes = serializePdf(pages, {
        title: `${clean(manifest.audit.projectName)} audit report`,
        creationDateIso: manifest.generatedAt,
      });
      return { bytes, meta };
    } catch (e) {
      if (!(e instanceof PdfLayoutError)) throw e;
      lastErr = e;
    }
  }
  throw lastErr;
}
