// PDF report contract (Phase 6, key 6b-pdf-breadth). Browser-safe: no node: imports.
//
// A PDF is one more PURE RENDERING of the same ReportManifest that HTML/JSON/CSV use (see reports.ts). It never has
// its own data source, so it cannot disagree with them, and it inherits the manifest's masking. The renderer itself
// lives in apps/api/src/reports-pdf; this file holds the contract and the pure "what may page 1 say" logic so the
// web app and tests can use it too.
//
// Invariants (also enforced by DB CHECKs in migration 0030 and by written tests):
//  - the full limitations list is on page 1 (never pushed to a later page);
//  - an audit in which no module completed states "nothing was assessed" and can never read as a clean result;
//  - the words "clean", "secure", "safe" and "passed" are never used to describe an outcome;
//  - no external fetch at render time (no fonts, images or links are loaded; the file has no URI actions).

import { z } from 'zod';
import type { ReportManifest } from './reports.js';

export const PDF_REPORT_FORMAT = 'pdf' as const;
/** Bump when the layout changes in a way that changes the bytes for the same manifest. */
export const PDF_RENDERER_ID = 'builtin-pdf' as const;
export const PDF_RENDERER_VERSION = '1.0.0';
/** Same 5-minute signed-link TTL as the other report formats (report-types.ts REPORT_LINK_TTL_SECONDS). */
export const PDF_LINK_TTL_SECONDS = 300;
/** Findings drawn in the PDF; the rest stay in the CSV/JSON report and the PDF says so. Keeps size and page count bounded. */
export const PDF_MAX_FINDINGS = 2000;

export const PdfReportCreateRequestSchema = z.object({ auditId: z.string().uuid() }).strict();
export type PdfReportCreateRequest = z.infer<typeof PdfReportCreateRequestSchema>;

/** What page 1 says about the scope of the audit. */
export type PdfStatementKind = 'nothing_assessed' | 'partial' | 'assessed_scope';

export interface PdfStatement {
  kind: PdfStatementKind;
  /** Short heading shown in the banner. */
  heading: string;
  /** Plain-language body. Never uses clean / secure / safe / passed. */
  body: string;
  completedModules: number;
  totalModules: number;
  notAssessedModules: number;
  notAssessedChecks: number;
}

/** Words a PDF banner/summary may never use about an outcome (tested). */
export const PDF_FORBIDDEN_OUTCOME_WORDS = ['clean', 'secure', 'safe', 'passed', 'no vulnerabilities'] as const;

/**
 * The page-1 scope statement, derived only from the manifest.
 *  - no module completed            -> nothing_assessed (an empty findings list means no check ran);
 *  - something not assessed         -> partial;
 *  - everything planned completed   -> assessed_scope ("no issues found in assessed scope" is allowed ONLY here and
 *                                      only when there are zero findings).
 * not_applicable modules are a fact about the project, so they count in neither numerator nor "not assessed".
 */
export function pdfStatementOf(manifest: ReportManifest): PdfStatement {
  const completed = manifest.modules.filter((m) => m.status === 'completed').length;
  const total = manifest.modules.filter((m) => m.status !== 'not_applicable').length;
  const na = manifest.modulesNotAssessed.length;
  const nc = manifest.checksNotAssessed.length;
  const base = { completedModules: completed, totalModules: total, notAssessedModules: na, notAssessedChecks: nc };

  if (completed === 0) {
    return {
      kind: 'nothing_assessed',
      heading: 'NOTHING WAS ASSESSED',
      body:
        'No module finished for this audit, so this report says nothing about the quality or security of the code. ' +
        'An empty findings list here only means that no check ran. Do not treat this report as a result.',
      ...base,
    };
  }
  if (na > 0 || nc > 0) {
    return {
      kind: 'partial',
      heading: 'PARTIAL ASSESSMENT',
      body:
        `${completed} of ${total} modules finished. ${na} module(s) and ${nc} check(s) were not assessed and are listed ` +
        'under "Modules not assessed". Nothing can be concluded about them.',
      ...base,
    };
  }
  const n = manifest.findings.length;
  return {
    kind: 'assessed_scope',
    heading: 'ASSESSED SCOPE ONLY',
    body:
      n === 0
        ? `All ${completed} planned modules finished. No issues found in assessed scope. This is not a statement about anything outside the checks that ran.`
        : `All ${completed} planned modules finished and reported ${n} finding(s). This is not a statement about anything outside the checks that ran.`,
    ...base,
  };
}

/** True when `text` uses a word PDF_FORBIDDEN_OUTCOME_WORDS forbids (case-insensitive, whole-word). */
export function usesForbiddenOutcomeWord(text: string): boolean {
  return PDF_FORBIDDEN_OUTCOME_WORDS.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(text));
}

/** Facts about one rendered PDF, stored in report_pdf_meta (migration 0030). Computed by the renderer, not by the caller. */
export interface PdfRenderMeta {
  renderer: typeof PDF_RENDERER_ID;
  rendererVersion: string;
  pageCount: number;
  statementKind: PdfStatementKind;
  assessedModuleCount: number;
  notAssessedModuleCount: number;
  findingsTotal: number;
  findingsListed: number;
  findingsTruncated: boolean;
  /** Always true for a stored PDF: the renderer throws instead of producing a PDF whose limitations miss page 1. */
  limitationsOnFirstPage: true;
  /** Always true: every dynamic string went through the scrub step. */
  maskingApplied: true;
}

export interface PdfReportDto {
  id: string;
  auditId: string;
  projectName: string;
  format: typeof PDF_REPORT_FORMAT;
  sizeBytes: number;
  manifestHash: string;
  pageCount: number;
  statementKind: PdfStatementKind;
  createdAt: string;
  expiresAt: string;
}

export interface PdfReportLinkResponse {
  url: string;
  expiresAt: string;
}
