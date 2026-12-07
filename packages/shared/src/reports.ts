// Reports contract (workstream F, Doc 02 section 5.7, Doc 09 section 4.9).
//
// A report is built from ONE immutable manifest (buildReportManifest). HTML, JSON and CSV are pure renderings of
// that manifest, and manifestHashOf() fingerprints it, so the three formats can never disagree about content.
//
// Invariants enforced here (not only in the UI):
//  - limitations is never empty (buildReportManifest throws RequiredSectionError);
//  - modulesNotAssessed and checksNotAssessed are always present (an empty array is a valid, explicit value);
//  - evidence is masked: module 06 evidence must be the fixed mask, other modules are run through scrubText;
//  - HTML escapes every dynamic string and contains no script; CSV neutralises spreadsheet formulas.
//
// This file is browser-safe: it uses no node: imports. SHA-256 is implemented inline for that reason.

import { z } from 'zod';
import type { AuditPlan } from './audit-plan.js';
import type { Confidence, Severity } from './finding.js';
import type { ScoreSummary } from './scores.js';
import { MASK_FIXED, isMaskedSnippet, scrubText } from './mask.js';

export const REPORT_FORMATS = ['html', 'json', 'csv'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** Bump when the manifest shape changes in a way readers must notice. */
export const REPORT_VERSION = '1.0.0';

/** Hard cap shared with the DB check on reports.size_bytes (50 MiB). */
export const MAX_REPORT_BYTES = 52428800;

export const ReportCreateRequestSchema = z
  .object({
    auditId: z.string().uuid(),
    format: z.enum(REPORT_FORMATS),
  })
  .strict();
export type ReportCreateRequest = z.infer<typeof ReportCreateRequestSchema>;

export interface ReportDto {
  id: string;
  auditId: string;
  projectName: string;
  format: ReportFormat;
  sizeBytes: number;
  manifestHash: string;
  createdAt: string;
  expiresAt: string;
}

export interface ReportListResponse {
  reports: ReportDto[];
}

export interface ReportLinkResponse {
  url: string;
  expiresAt: string;
}

/**
 * Fixed statements every report carries (Doc 02 FR-RPT-2, Doc 09 4.9). Plain language. They state what the
 * product does NOT do; a report must never read as a certification. No item may be removed without a decision record.
 */
export const REPORT_LIMITATIONS: string[] = [
  'This report is not a certification, attestation or compliance statement. It lists what the automated checks found in the scope they assessed.',
  'Only the checks that ran are covered. Modules and checks that were not assessed are listed in "Modules not assessed"; nothing can be concluded about them.',
  '"No issues found in assessed scope" means the checks that ran reported nothing. It does not mean the code has no vulnerabilities.',
  'The report is a point-in-time view of one code version (see the audit hash). Later changes, new vulnerabilities and newly published advisories are not reflected.',
  'Scanners produce false positives and false negatives. Findings marked with lower confidence need human review, and issues the scanners cannot detect are not reported.',
  'ZIP uploads do not include git history, so checks that need history (for example secrets in past commits) were not performed for them.',
  'Dependency results depend on the vulnerability database copy that was available at scan time; its date is part of the scan record. Newer advisories are not included.',
  'Only static checks on source files were run. No running application, live site or infrastructure was tested in this version.',
  'No AI or language model was used to produce this report or its findings in this version.',
  'Secret values are never stored or shown. Evidence for secret findings is a fixed mask, so the report cannot be used to recover a credential.',
  'Scores summarise findings under the stated formula version. When coverage is partial the score is capped and flagged, and a perfect score is not possible.',
];

export class RequiredSectionError extends Error {
  readonly section: string;
  constructor(section: string) {
    super(`Report cannot be built without the required section: ${section}`);
    this.name = 'RequiredSectionError';
    this.section = section;
  }
}

export interface ReportFinding {
  id: string;
  moduleId: string;
  ruleId: string;
  title: string;
  severity: Severity;
  confidence: Confidence;
  status: string | null;
  filePath: string | null;
  line: number | null;
  /** Masked evidence only (see header). */
  evidenceMasked: string | null;
  cwe: string[];
  package: { ecosystem: string; name: string; installedVersion: string | null; fixedVersion: string | null } | null;
  detectedAt: string;
}

export interface ReportModuleStatus {
  moduleId: string;
  name: string;
  /** audit_modules.status: 'completed' | 'not_assessed' | 'error' | 'not_applicable' | other in-flight values. */
  status: string;
  reasonCode: string | null;
  reason: string | null;
}

export interface ReportCheckNotAssessed {
  moduleId: string;
  checkId: string;
  name: string;
  reasonCode: string | null;
  reason: string | null;
}

export interface ReportManifest {
  reportVersion: string;
  generatedAt: string;
  audit: {
    id: string;
    projectName: string;
    contentHash: string | null;
    profile: string;
    createdAt: string;
    finishedAt: string | null;
    status: string;
  };
  plan: AuditPlan;
  modules: { moduleId: string; name: string; status: string; reasonCode: string | null; reason: string | null }[];
  scannerManifest: { scanner: string; version: string; moduleId: string }[];
  scores: ScoreSummary | null;
  coverage: { overall: number; partial: boolean } | null;
  findings: ReportFinding[];
  modulesNotAssessed: { moduleId: string; name: string; reasonCode: string; reason: string }[];
  /** Check-level gaps (for example 'Secrets in git history'): checks with outcome not_assessed. Always present. */
  checksNotAssessed: ReportCheckNotAssessed[];
  limitations: string[];
  formulaVersion: string | null;
}

export interface BuildReportInput {
  generatedAt: string;
  audit: ReportManifest['audit'];
  plan: AuditPlan;
  modules: ReportModuleStatus[];
  scannerManifest: ReportManifest['scannerManifest'];
  scores: ScoreSummary | null;
  coverage: ReportManifest['coverage'];
  findings: ReportFinding[];
  /** Optional for callers; absent means no check-level gaps. */
  checksNotAssessed?: ReportCheckNotAssessed[];
  limitations: string[];
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

function sanitizeEvidence(moduleId: string, evidence: string | null): string | null {
  if (evidence === null || evidence === undefined) return null;
  if (moduleId === '06') return isMaskedSnippet(evidence) ? evidence : MASK_FIXED;
  return scrubText(evidence);
}

/**
 * Assemble the manifest. Throws RequiredSectionError when limitations is empty. Never copies unknown properties
 * from findings (so raw scanner output cannot leak in), and always emits modulesNotAssessed.
 */
export function buildReportManifest(input: BuildReportInput): ReportManifest {
  if (!Array.isArray(input.limitations) || input.limitations.filter((l) => l.trim().length > 0).length === 0) {
    throw new RequiredSectionError('Limitations and assumptions');
  }

  const findings: ReportFinding[] = input.findings.map((f) => ({
    id: f.id,
    moduleId: f.moduleId,
    ruleId: f.ruleId,
    title: f.title,
    severity: f.severity,
    confidence: f.confidence,
    status: f.status ?? null,
    filePath: f.filePath ?? null,
    line: f.line ?? null,
    evidenceMasked: sanitizeEvidence(f.moduleId, f.evidenceMasked),
    cwe: [...(f.cwe ?? [])],
    package: f.package
      ? {
          ecosystem: f.package.ecosystem,
          name: f.package.name,
          installedVersion: f.package.installedVersion ?? null,
          fixedVersion: f.package.fixedVersion ?? null,
        }
      : null,
    detectedAt: f.detectedAt,
  }));
  // Deterministic order so the same audit always hashes the same.
  findings.sort(
    (a, b) =>
      (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
      a.moduleId.localeCompare(b.moduleId) ||
      a.ruleId.localeCompare(b.ruleId) ||
      (a.filePath ?? '').localeCompare(b.filePath ?? '') ||
      (a.line ?? 0) - (b.line ?? 0) ||
      a.id.localeCompare(b.id),
  );

  const modules = input.modules.map((m) => ({
    moduleId: m.moduleId,
    name: m.name,
    status: m.status,
    reasonCode: m.reasonCode ?? null,
    reason: m.reason ?? null,
  }));

  // Not assessed = any module that did not complete and is not "not applicable" (conservative: in-flight
  // statuses count as not assessed), plus every module the plan declared it would not run.
  const notAssessed = new Map<string, { moduleId: string; name: string; reasonCode: string; reason: string }>();
  for (const m of modules) {
    if (m.status === 'completed' || m.status === 'not_applicable') continue;
    notAssessed.set(m.moduleId, {
      moduleId: m.moduleId,
      name: m.name,
      reasonCode: m.reasonCode ?? m.status,
      reason: m.reason ?? 'This module did not finish, so nothing is known about it.',
    });
  }
  for (const s of input.plan.willNotRun) {
    if (notAssessed.has(s.moduleId)) continue;
    // A module listed as not_applicable above is a distinct state; do not relabel it.
    if (modules.some((m) => m.moduleId === s.moduleId && (m.status === 'completed' || m.status === 'not_applicable'))) continue;
    notAssessed.set(s.moduleId, { moduleId: s.moduleId, name: s.name, reasonCode: s.reasonCode, reason: s.reason });
  }

  return {
    reportVersion: REPORT_VERSION,
    generatedAt: input.generatedAt,
    audit: { ...input.audit },
    plan: input.plan,
    modules,
    scannerManifest: input.scannerManifest.map((s) => ({ scanner: s.scanner, version: s.version, moduleId: s.moduleId })),
    scores: input.scores,
    coverage: input.coverage,
    findings,
    modulesNotAssessed: [...notAssessed.values()].sort((a, b) => a.moduleId.localeCompare(b.moduleId)),
    checksNotAssessed: (input.checksNotAssessed ?? [])
      .map((k) => ({
        moduleId: k.moduleId,
        checkId: k.checkId,
        name: k.name,
        reasonCode: k.reasonCode ?? null,
        reason: k.reason ?? null,
      }))
      .sort((a, b) => a.moduleId.localeCompare(b.moduleId) || a.checkId.localeCompare(b.checkId)),
    limitations: input.limitations.map((l) => l.trim()).filter((l) => l.length > 0),
    formulaVersion: input.scores?.formulaVersion ?? null,
  };
}

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

/** JSON with object keys sorted recursively and undefined dropped: the same data always gives the same text. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const s = JSON.stringify(value);
    return s === undefined ? 'null' : s;
  }
  if (Array.isArray(value)) return '[' + value.map((v) => canonicalJson(v)).join(',') + ']';
  const obj = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const k of Object.keys(obj).sort()) {
    if (obj[k] === undefined) continue;
    parts.push(JSON.stringify(k) + ':' + canonicalJson(obj[k]));
  }
  return '{' + parts.join(',') + '}';
}

// SHA-256 (FIPS 180-4), inline so this file stays browser-safe. Constants are derived from primes as the standard
// defines them (fractional parts of square and cube roots); reports.test.ts checks the 'abc' test vector.
const SHA_PRIMES: number[] = (() => {
  const out: number[] = [];
  for (let n = 2; out.length < 64; n++) {
    if (out.every((p) => n % p !== 0)) out.push(n);
  }
  return out;
})();
const frac32 = (x: number): number => Math.floor((x - Math.floor(x)) * 4294967296) >>> 0;
const SHA_K = SHA_PRIMES.map((p) => frac32(Math.pow(p, 1 / 3)));
const SHA_H0 = SHA_PRIMES.slice(0, 8).map((p) => frac32(Math.pow(p, 1 / 2)));

export function reportSha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 4294967296), false);
  view.setUint32(padded.length - 4, bitLen >>> 0, false);

  const h = SHA_H0.slice();
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0;
    h[5] = (h[5]! + f) >>> 0;
    h[6] = (h[6]! + g) >>> 0;
    h[7] = (h[7]! + hh) >>> 0;
  }
  return h.map((x) => x.toString(16).padStart(8, '0')).join('');
}

/** sha256 of the canonical (key-sorted) JSON of the manifest, lower-case hex. */
export function manifestHashOf(manifest: ReportManifest): string {
  return reportSha256Hex(canonicalJson(manifest));
}

// ---------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------

export function renderReportJson(manifest: ReportManifest): string {
  return JSON.stringify(JSON.parse(canonicalJson(manifest)), null, 2) + '\n';
}

/**
 * One CSV cell. Cells starting with = + - @ tab or CR are prefixed with an apostrophe so spreadsheets do not run
 * them as formulas (finite numbers are written as-is). RFC 4180 quoting for commas, quotes and line breaks.
 */
export function csvEscapeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  const finiteNumber = typeof value === 'number' && Number.isFinite(value);
  if (!finiteNumber && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

const CSV_COLUMNS = [
  'recordType',
  'moduleId',
  'ruleId',
  'title',
  'severity',
  'confidence',
  'status',
  'filePath',
  'line',
  'evidenceMasked',
  'cwe',
  'packageEcosystem',
  'packageName',
  'installedVersion',
  'fixedVersion',
  'detectedAt',
  'reasonCode',
  'reason',
] as const;

/**
 * CSV with one table: finding rows, then "module_not_assessed" rows, then "limitation" rows, so the required
 * sections survive in the flat format too. Lines end with CRLF (RFC 4180).
 */
export function renderReportCsv(manifest: ReportManifest): string {
  const rows: unknown[][] = [];
  rows.push([...CSV_COLUMNS]);
  const blank = (n: number) => new Array<unknown>(n).fill('');
  for (const f of manifest.findings) {
    rows.push([
      'finding',
      f.moduleId,
      f.ruleId,
      f.title,
      f.severity,
      f.confidence,
      f.status ?? '',
      f.filePath ?? '',
      f.line ?? '',
      f.evidenceMasked ?? '',
      f.cwe.join(' '),
      f.package?.ecosystem ?? '',
      f.package?.name ?? '',
      f.package?.installedVersion ?? '',
      f.package?.fixedVersion ?? '',
      f.detectedAt,
      '',
      '',
    ]);
  }
  for (const m of manifest.modulesNotAssessed) {
    const r = blank(CSV_COLUMNS.length);
    r[0] = 'module_not_assessed';
    r[1] = m.moduleId;
    r[3] = m.name;
    r[16] = m.reasonCode;
    r[17] = m.reason;
    rows.push(r);
  }
  for (const k of manifest.checksNotAssessed) {
    const r = blank(CSV_COLUMNS.length);
    r[0] = 'check_not_assessed';
    r[1] = k.moduleId;
    r[2] = k.checkId;
    r[3] = k.name;
    r[16] = k.reasonCode ?? '';
    r[17] = k.reason ?? '';
    rows.push(r);
  }
  for (const l of manifest.limitations) {
    const r = blank(CSV_COLUMNS.length);
    r[0] = 'limitation';
    r[17] = l;
    rows.push(r);
  }
  return rows.map((r) => r.map(csvEscapeCell).join(',')).join('\r\n') + '\r\n';
}

const HTML_ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Escape for HTML text AND attribute values. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ESC[c]!);
}

const READINESS_TEXT: Record<string, string> = {
  not_ready: 'Not ready: blocking findings or failed mandatory checks',
  conditionally_ready: 'Conditionally ready: review the open items and the modules not assessed',
  ready_assessed_scope: 'No blocking issues found in assessed scope',
};
const SEVERITY_CLASSES = new Set(['critical', 'high', 'medium', 'low', 'info']);

const pct = (n: number): string => `${Math.round(n * 100)}%`;

/**
 * Self-contained HTML: inline CSS only, no scripts, a CSP that forbids everything but inline styles, and every
 * dynamic string escaped. Required sections are always rendered.
 */
export function renderReportHtml(manifest: ReportManifest): string {
  const e = escapeHtml;
  const a = manifest.audit;
  const out: string[] = [];
  out.push('<!doctype html><html lang="en"><head><meta charset="utf-8">');
  out.push(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`);
  out.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  out.push(`<title>${e(a.projectName)} audit report</title>`);
  out.push(
    '<style>body{font:15px/1.5 system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#1f2937}' +
      'h1,h2{margin:1.6rem 0 .5rem}table{border-collapse:collapse;width:100%;font-size:13px}' +
      'th,td{border:1px solid #d1d5db;padding:4px 8px;text-align:left;vertical-align:top;word-break:break-word}' +
      'th{background:#f3f4f6}.sev-critical{background:#fde2e2}.sev-high{background:#fdebd3}.sev-medium{background:#fdf6c9}' +
      '.sev-low{background:#e3f1fd}.sev-info{background:#eef0f2}.note{background:#f3f4f6;padding:.6rem 1rem;border-radius:6px}' +
      '.muted{color:#6b7280}</style></head><body>',
  );
  out.push(`<h1>${e(a.projectName)} audit report</h1>`);
  out.push(`<p class="muted">Generated ${e(manifest.generatedAt)}. Report format version ${e(manifest.reportVersion)}.</p>`);

  out.push('<h2>Audit</h2><table><tbody>');
  const kv = (k: string, v: unknown) => out.push(`<tr><th>${e(k)}</th><td>${e(v ?? 'not available')}</td></tr>`);
  kv('Audit id', a.id);
  kv('Code version hash', a.contentHash);
  kv('Profile', a.profile);
  kv('Status', a.status);
  kv('Started', a.createdAt);
  kv('Finished', a.finishedAt);
  out.push('</tbody></table>');

  out.push('<h2>Summary</h2>');
  if (manifest.scores) {
    const s = manifest.scores;
    out.push(
      `<p>${e(READINESS_TEXT[s.readiness] ?? s.readiness)}.</p>` +
        `<p>Overall score: ${s.overall.score === null ? 'not shown (not enough coverage)' : e(s.overall.score)} ` +
        `(cap ${e(s.overall.cap)} from coverage ${e(pct(s.overall.coverage))}${s.overall.partial ? ', partial: mandatory checks were not assessed' : ''}). ` +
        `Score formula version ${e(s.formulaVersion)}: module score = 100 minus the sum of severity weight times confidence factor times capped count.</p>`,
    );
    out.push('<table><thead><tr><th>Module</th><th>Score</th><th>Coverage</th><th>Partial</th></tr></thead><tbody>');
    for (const m of s.modules) {
      out.push(
        `<tr><td>${e(m.moduleId)}</td><td>${m.score === null ? 'not enough coverage' : e(m.score)}</td><td>${e(pct(m.coverage))}</td><td>${m.partial ? 'yes' : 'no'}</td></tr>`,
      );
    }
    out.push('</tbody></table>');
  } else {
    out.push('<p>No score was calculated for this audit.</p>');
  }
  if (manifest.coverage) {
    out.push(`<p>Overall coverage ${e(pct(manifest.coverage.overall))}${manifest.coverage.partial ? ' (partial)' : ''}.</p>`);
  }

  out.push('<h2>Modules</h2><table><thead><tr><th>Module</th><th>Name</th><th>Status</th><th>Reason</th></tr></thead><tbody>');
  for (const m of manifest.modules) {
    out.push(`<tr><td>${e(m.moduleId)}</td><td>${e(m.name)}</td><td>${e(m.status)}</td><td>${e(m.reason ?? '')}</td></tr>`);
  }
  out.push('</tbody></table>');

  out.push(`<h2>Findings (${manifest.findings.length})</h2>`);
  if (manifest.findings.length === 0) {
    const anyCompleted = manifest.modules.some((m) => m.status === 'completed');
    out.push(
      anyCompleted
        ? '<p>No issues found in assessed scope. See "Modules not assessed" below for what was not covered.</p>'
        : '<p>No findings were recorded, but no module completed, so nothing was assessed. See "Modules not assessed" below.</p>',
    );
  } else {
    out.push(
      '<table><thead><tr><th>Severity</th><th>Confidence</th><th>Module</th><th>Rule</th><th>Title</th><th>Location</th><th>Evidence (masked)</th><th>Package</th></tr></thead><tbody>',
    );
    for (const f of manifest.findings) {
      const cls = SEVERITY_CLASSES.has(f.severity) ? `sev-${f.severity}` : '';
      const loc = f.filePath ? `${f.filePath}${f.line !== null ? ':' + f.line : ''}` : '';
      const pkg = f.package
        ? `${f.package.ecosystem}/${f.package.name} ${f.package.installedVersion ?? ''}${f.package.fixedVersion ? ' (fixed in ' + f.package.fixedVersion + ')' : ''}`
        : '';
      out.push(
        `<tr class="${cls}"><td>${e(f.severity)}</td><td>${e(f.confidence)}</td><td>${e(f.moduleId)}</td><td>${e(f.ruleId)}</td>` +
          `<td>${e(f.title)}</td><td>${e(loc)}</td><td>${e(f.evidenceMasked ?? '')}</td><td>${e(pkg)}</td></tr>`,
      );
    }
    out.push('</tbody></table>');
  }

  out.push('<h2>Modules not assessed</h2>');
  if (manifest.modulesNotAssessed.length === 0) {
    out.push('<p>Every module in the plan finished or was not applicable.</p>');
  } else {
    out.push('<table><thead><tr><th>Module</th><th>Name</th><th>Reason code</th><th>Reason</th></tr></thead><tbody>');
    for (const m of manifest.modulesNotAssessed) {
      out.push(`<tr><td>${e(m.moduleId)}</td><td>${e(m.name)}</td><td>${e(m.reasonCode)}</td><td>${e(m.reason)}</td></tr>`);
    }
    out.push('</tbody></table>');
  }
  out.push('<h3>Checks not assessed</h3>');
  if (manifest.checksNotAssessed.length === 0) {
    out.push('<p>None</p>');
  } else {
    out.push('<ul>');
    for (const k of manifest.checksNotAssessed) {
      const why = [k.reasonCode, k.reason].filter((x) => x).join(': ');
      out.push(`<li>${e(k.moduleId)} / ${e(k.name)}${why ? ' (' + e(why) + ')' : ''}</li>`);
    }
    out.push('</ul>');
  }

  out.push('<h2>Scanners and versions</h2>');
  if (manifest.scannerManifest.length === 0) {
    out.push('<p>No scanner ran for this audit.</p>');
  } else {
    out.push('<table><thead><tr><th>Module</th><th>Scanner</th><th>Version</th></tr></thead><tbody>');
    for (const s of manifest.scannerManifest) {
      out.push(`<tr><td>${e(s.moduleId)}</td><td>${e(s.scanner)}</td><td>${e(s.version)}</td></tr>`);
    }
    out.push('</tbody></table>');
  }

  out.push('<h2>Limitations and assumptions</h2><div class="note"><ul>');
  for (const l of manifest.limitations) out.push(`<li>${e(l)}</li>`);
  out.push('</ul></div></body></html>');
  return out.join('\n');
}
