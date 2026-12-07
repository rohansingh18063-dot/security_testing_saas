import type { NormalizedFinding, Severity } from '@audit/shared';

/**
 * Turns the generic semgrep adapter output into T2 findings.
 *
 * Why this exists (the adapter is module-01 shaped and shared, so it is not edited):
 * - the adapter hard-codes moduleId '01' and derives titles from rule ids: we set the module and the rule's own
 *   plain-language title (rule metadata.title);
 * - rules marked metadata.hypothesis=true are pattern-shaped guesses: severity is capped at 'low' and confidence is
 *   'potential', and the title keeps its "Possible:" prefix. The deterministic engine, not the rule author, owns
 *   final severity, so nothing here can raise it;
 * - evidence is masked or dropped: a log-statement or credential rule's matched line can contain the very secret it
 *   is about. For CWE-532/798/522/312/200 the snippet is dropped; for every other rule the snippet is masked.
 */

/** Rule ids of this package. Anything else semgrep returned (for example module 01 rules) is ignored. */
export const T2_RULE_PREFIX = 't2-';

const NO_SNIPPET_CWE = new Set(['CWE-532', 'CWE-798', 'CWE-522', 'CWE-312', 'CWE-200']);
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 1000;
const SNIPPET_MAX = 200;
const PATH_MAX = 1000;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]+/g;

const TEST_DIR_RE = /(^|\/)(__tests__|tests?|spec|specs|e2e|__mocks__|__fixtures__|fixtures?|cypress|playwright)\//i;
const TEST_FILE_RE = /(\.(test|spec)\.[cm]?[jt]sx?$)|((^|\/)test_[^/]*\.py$)|(_test\.py$)|((^|\/)conftest\.py$)/i;

/** True for paths that hold tests, fixtures or mocks. Module 12 keeps them; the other T2 modules drop them. */
export function isTestPath(path: string): boolean {
  const p = path.replace(/\\/g, '/');
  return TEST_DIR_RE.test(p) || TEST_FILE_RE.test(p);
}

/** semgrep check ids are dotted paths ending in the rule id: keep only the last segment. */
export function ruleIdOf(checkId: string): string {
  return checkId.split('.').pop() ?? checkId;
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, '[redacted]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[redacted]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[redacted]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, '[redacted]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [redacted]'],
  // name = "value" style assignments for credential-looking names
  [/\b(password|passwd|pwd|secret|token|api[_-]?key|private[_-]?key)(\s*[:=]\s*)(["'`]).*?\3/gi, '$1$2$3[redacted]$3'],
  // any long opaque quoted literal
  [/(["'`])[A-Za-z0-9+/=_.-]{24,}\1/g, '$1[redacted]$1'],
];

/** Pure and total: collapses whitespace, redacts credential-shaped text, caps length. Never returns the raw input. */
export function maskSnippet(snippet: string): string {
  let s = snippet.replace(CONTROL_RE, ' ').replace(/\s+/g, ' ').trim();
  for (const [re, rep] of SECRET_PATTERNS) s = s.replace(re, rep);
  return s.length > SNIPPET_MAX ? `${s.slice(0, SNIPPET_MAX)}...` : s;
}

function clean(s: string, max: number): string {
  const t = s.replace(CONTROL_RE, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
}

interface RuleMeta {
  title?: string;
  hypothesis: boolean;
}

/** Reads title/hypothesis from the adapter's retained raw record. Missing or odd values fall back safely. */
export function ruleMetaOf(f: NormalizedFinding): RuleMeta {
  const meta = (f.raw as { extra?: { metadata?: Record<string, unknown> } } | undefined)?.extra?.metadata ?? {};
  const title = typeof meta.title === 'string' && meta.title.trim() !== '' ? meta.title : undefined;
  // YAML `true` arrives as boolean true in semgrep JSON; accept the string form defensively.
  const hypothesis = meta.hypothesis === true || meta.hypothesis === 'true';
  return { title, hypothesis };
}

const LOW_OR_BELOW: ReadonlySet<Severity> = new Set<Severity>(['low', 'info']);

export interface NormalizeOpts {
  moduleId: string;
  /** Module 12 passes true. */
  keepTestPaths: boolean;
}

/**
 * Returns the T2 version of an adapter finding, or null when it is not ours or sits in a test path we ignore.
 * `raw` is always removed (it holds the matched source lines).
 */
export function normalizeT2Finding(f: NormalizedFinding, opts: NormalizeOpts): NormalizedFinding | null {
  const ruleId = ruleIdOf(f.ruleId);
  if (!ruleId.startsWith(T2_RULE_PREFIX)) return null;
  const file = f.file ? clean(f.file, PATH_MAX) : undefined;
  if (!opts.keepTestPaths && file && isTestPath(file)) return null;

  const meta = ruleMetaOf(f);
  const severity: Severity = meta.hypothesis && !LOW_OR_BELOW.has(f.severity) ? 'low' : f.severity;
  // A static rule match is never 'confirmed'; guesses are always 'potential'.
  const confidence = meta.hypothesis ? 'potential' : f.confidence === 'confirmed' ? 'likely' : f.confidence;

  const baseDescription = f.description ? clean(f.description, DESCRIPTION_MAX) : '';
  const note = meta.hypothesis
    ? ' This is a lead from a code pattern, not a confirmed problem: a person has to check it.'
    : '';

  const out: NormalizedFinding = {
    scanner: f.scanner,
    scannerVersion: f.scannerVersion,
    ruleId,
    moduleId: opts.moduleId,
    title: clean(meta.title ?? f.title, TITLE_MAX),
    severity,
    confidence,
  };
  const description = clean(`${baseDescription}${note}`, DESCRIPTION_MAX);
  if (description !== '') out.description = description;
  if (file) out.file = file;
  if (typeof f.line === 'number') out.line = f.line;
  if (typeof f.endLine === 'number') out.endLine = f.endLine;
  if (f.cwe && f.cwe.length > 0) out.cwe = f.cwe;

  const dropSnippet = (f.cwe ?? []).some((c) => NO_SNIPPET_CWE.has(c.toUpperCase()));
  if (!dropSnippet && f.evidence?.snippet) {
    out.evidence = { snippet: maskSnippet(f.evidence.snippet), masked: true };
  }
  return out;
}

/** Counts per rule id: safe to log and to store in a summary (no finding text). */
export function countByRule(findings: NormalizedFinding[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of findings) out[f.ruleId] = (out[f.ruleId] ?? 0) + 1;
  return out;
}
