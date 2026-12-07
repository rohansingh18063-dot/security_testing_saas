// Semgrep adapter (module 01, AppSec). Pure function: parses semgrep's `--json` output into
// NormalizedFinding[]. No I/O, no process execution.
//
// CWE-798 (hard-coded credentials) findings are routed to module 06 (Secrets) so they sit next to the
// gitleaks findings instead of duplicating them under module 01. The adapter keeps the semgrep rule id
// (the T2 and breadth runners reuse it); `toSecretsFinding` below produces the ingest-safe module 06 shape and
// `mergeSecretFindings` de-duplicates against gitleaks. The matched line of such a finding is never kept.
import { buildMaskedSnippet, containsLikelySecret, sha256Hex } from '@audit/shared';
import type {
  AdapterContext,
  Confidence,
  NormalizedFinding,
  ScannerAdapter,
  Severity,
} from '@audit/shared';

/** Path the target is mounted at inside the scanner container (see scripts/run-scanner.*). */
const CONTAINER_TARGET = '/scan';

interface SemgrepResult {
  check_id?: string;
  path?: string;
  start?: { line?: number };
  end?: { line?: number };
  extra?: {
    message?: string;
    severity?: string;
    lines?: string;
    metadata?: {
      cwe?: string | string[];
      confidence?: string;
      [k: string]: unknown;
    };
  };
}

interface SemgrepOutput {
  version?: string;
  results?: SemgrepResult[];
}

const SEVERITY_MAP: Record<string, Severity> = {
  ERROR: 'high',
  WARNING: 'medium',
  INFO: 'low',
};

const CONFIDENCE_VALUES: readonly Confidence[] = ['confirmed', 'likely', 'potential', 'fp_candidate'];

/**
 * Semgrep rule metadata uses HIGH/MEDIUM/LOW. We never claim 'confirmed' from a static rule match:
 * HIGH -> likely, MEDIUM/LOW -> potential. Values already in our vocabulary pass through.
 * Missing or unknown -> 'likely' (the default for this engine).
 */
function mapConfidence(value: unknown): Confidence {
  if (typeof value !== 'string') return 'likely';
  const v = value.trim().toLowerCase();
  if ((CONFIDENCE_VALUES as readonly string[]).includes(v)) return v as Confidence;
  if (v === 'high') return 'likely';
  if (v === 'medium' || v === 'low') return 'potential';
  return 'likely';
}

/** Accepts "CWE-798", "CWE-798: Use of Hard-coded Credentials", or arrays of those. */
function extractCwe(value: unknown): string[] | undefined {
  const items = Array.isArray(value) ? value : value === undefined ? [] : [value];
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const m = /CWE-\d+/i.exec(item);
    if (m) {
      const id = m[0].toUpperCase();
      if (!out.includes(id)) out.push(id);
    }
  }
  return out.length ? out : undefined;
}

/** Normalize to a forward-slash path relative to the scanned root. */
export function relativizePath(rawPath: string, targetRoot: string): string {
  const p = rawPath.replace(/\\/g, '/');
  const root = targetRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  let rel = p;
  if (root && (p === root || p.startsWith(root + '/'))) {
    rel = p.slice(root.length);
  } else if (p === CONTAINER_TARGET || p.startsWith(CONTAINER_TARGET + '/')) {
    rel = p.slice(CONTAINER_TARGET.length);
  }
  return rel.replace(/^(\.\/|\/)+/, '');
}

/** Human-readable title from a rule id: "rules.js.hardcoded-jwt-secret" -> "hardcoded jwt secret". */
function titleFromRuleId(ruleId: string): string {
  const last = ruleId.split('.').pop() ?? ruleId;
  return last.replace(/[-_]+/g, ' ');
}

export const semgrepAdapter: ScannerAdapter = {
  name: 'semgrep',
  moduleId: '01',
  parse(rawOutput: string | object, ctx: AdapterContext): NormalizedFinding[] {
    const data = (typeof rawOutput === 'string' ? JSON.parse(rawOutput) : rawOutput) as SemgrepOutput;
    const version = typeof data.version === 'string' ? data.version : 'unknown';
    const results = Array.isArray(data.results) ? data.results : [];

    const findings: NormalizedFinding[] = [];
    for (const r of results) {
      if (!r.check_id || !r.path) continue; // malformed record; skip rather than invent data
      // Module 03 (API inventory) rules live in rules/semgrep/api-routes and are mounted by the AppSec run too; they are not module 01 findings.
      if ((r.check_id.split('.').pop() ?? '').startsWith('api-route-')) continue;
      const meta = r.extra?.metadata ?? {};
      const cwe = extractCwe(meta.cwe);
      const message = r.extra?.message;
      const isSecret = cwe?.includes('CWE-798') === true;
      const finding: NormalizedFinding = {
        scanner: 'semgrep',
        scannerVersion: version,
        ruleId: r.check_id,
        moduleId: isSecret ? '06' : '01',
        title: titleFromRuleId(r.check_id),
        severity: SEVERITY_MAP[(r.extra?.severity ?? '').toUpperCase()] ?? 'low',
        confidence: mapConfidence(meta.confidence),
        file: relativizePath(r.path, ctx.targetRoot),
        raw: r,
      };
      if (message) finding.description = message;
      if (typeof r.start?.line === 'number') finding.line = r.start.line;
      if (typeof r.end?.line === 'number') finding.endLine = r.end.line;
      if (cwe) finding.cwe = cwe;

      // Snippet: semgrep prints "requires login" when it has no snippet. Never include the matched
      // line for CWE-798 (hardcoded credentials): it would carry the secret itself.
      const lines = r.extra?.lines;
      if (isSecret) {
        // Fixed mask only (module 06 contract). `raw` still holds the record: callers must drop it (toSecretsFinding does).
        finding.evidence = { snippet: buildMaskedSnippet(''), masked: true };
      } else if (lines && lines !== 'requires login') {
        finding.evidence = { snippet: lines.slice(0, 300), masked: false };
      }
      findings.push(finding);
    }
    return findings;
  },
};

/** True for a semgrep finding that was routed to module 06 (CWE-798). */
export function isHardcodedSecretFinding(f: NormalizedFinding): boolean {
  return f.scanner === 'semgrep' && f.moduleId === '06' && f.cwe?.includes('CWE-798') === true;
}

/** Short slug rule id for module 06 ("^[a-z0-9][a-z0-9-]{0,39}$"): 'semgrep-' + last rule-id segment. Deterministic. */
export function secretRuleSlug(checkId: string): string {
  if (/^semgrep-[a-z0-9-]{1,32}$/.test(checkId)) return checkId; // already a slug: idempotent
  const last = (checkId.split('.').pop() ?? checkId).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const slug = `semgrep-${last || 'hardcoded-secret'}`;
  if (slug.length <= 40) return slug;
  return `${slug.slice(0, 31)}-${sha256Hex(checkId).slice(0, 8)}`;
}

/**
 * Ingest-safe module 06 form of a semgrep CWE-798 finding: slug rule id, fixed text, fixed mask, no `raw`,
 * no fingerprint. Never copies the matched line or the semgrep message (which may quote code).
 */
export function toSecretsFinding(f: NormalizedFinding): NormalizedFinding {
  const ruleId = secretRuleSlug(f.ruleId);
  const title = f.title && !containsLikelySecret(f.title) ? f.title : 'Possible hard-coded secret';
  const out: NormalizedFinding = {
    scanner: 'semgrep',
    scannerVersion: f.scannerVersion,
    ruleId,
    moduleId: '06',
    title,
    description: 'Possible hard-coded secret detected. The value is never stored.',
    severity: f.severity,
    confidence: f.confidence,
    cwe: ['CWE-798'],
    evidence: { masked: true, snippet: buildMaskedSnippet('') },
  };
  if (f.file !== undefined) out.file = f.file;
  if (f.line !== undefined) out.line = f.line;
  if (f.endLine !== undefined) out.endLine = f.endLine;
  return out;
}

const CONF_RANK: Record<Confidence, number> = { confirmed: 3, likely: 2, potential: 1, fp_candidate: 0 };
const SEV_RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

function overlaps(a: NormalizedFinding, b: NormalizedFinding): boolean {
  if (!a.file || a.file !== b.file || a.line === undefined || b.line === undefined) return false;
  const aEnd = Math.max(a.endLine ?? a.line, a.line);
  const bEnd = Math.max(b.endLine ?? b.line, b.line);
  return a.line <= bEnd && b.line <= aEnd;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Merge gitleaks (module 06) findings with semgrep CWE-798 findings into one list.
 * - Same file and overlapping line range -> ONE finding. Both engines' rule ids are listed in the description.
 *   Identity (scanner, rule id, line, hence fingerprint) stays that of the gitleaks finding, so an existing gitleaks
 *   finding is never re-opened or duplicated. Confidence and severity are the higher of the two.
 * - A finding only one engine saw is kept as is (semgrep ones in `toSecretsFinding` form).
 * - Findings without a file or line never match (kept separately rather than guessed).
 * Pure; inputs are not modified. Non-CWE-798 semgrep findings in `semgrep` are ignored.
 */
export function mergeSecretFindings(gitleaks: NormalizedFinding[], semgrep: NormalizedFinding[]): NormalizedFinding[] {
  const out: NormalizedFinding[] = gitleaks.map((g) => ({ ...g }));
  const sources = new Map<NormalizedFinding, string[]>(); // merged output finding -> semgrep rule ids
  const sg = semgrep.filter(isHardcodedSecretFinding).map(toSecretsFinding);
  const gitIdx = out.length;
  for (const s of sg) {
    // Prefer the exact line, else the first overlapping gitleaks finding (stable order).
    const hit =
      out.slice(0, gitIdx).find((g) => g.file === s.file && g.line !== undefined && g.line === s.line) ??
      out.slice(0, gitIdx).find((g) => overlaps(g, s));
    if (!hit) {
      out.push(s);
      continue;
    }
    if (CONF_RANK[s.confidence] > CONF_RANK[hit.confidence]) hit.confidence = s.confidence;
    if (SEV_RANK[s.severity] > SEV_RANK[hit.severity]) hit.severity = s.severity;
    const list = sources.get(hit) ?? [];
    if (!list.includes(s.ruleId)) list.push(s.ruleId);
    sources.set(hit, list);
  }
  for (const [g, ids] of sources) {
    const text = `Possible hard-coded secret detected by gitleaks (${g.ruleId}) and semgrep (${ids.join(', ')}). The value is never stored.`;
    g.description = containsLikelySecret(text) ? 'Possible hard-coded secret detected by gitleaks and semgrep. The value is never stored.' : text;
  }
  out.sort((a, b) => cmp(a.file ?? '', b.file ?? '') || (a.line ?? 0) - (b.line ?? 0) || cmp(a.ruleId, b.ruleId));
  return out;
}

export default semgrepAdapter;
