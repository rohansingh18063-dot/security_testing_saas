// Pure metric functions for AI triage (no I/O, no model calls). Written, not run (build-only phase).
//
// What is measured, and what is NOT:
//  - "FP reduction" is a HYPOTHETICAL view: if a reader hid every finding the AI called likely_false_positive, how many
//    of the deterministic engine's false positives would disappear, and how many REAL issues would be hidden with them.
//    The product never hides anything: the AI cannot change findings (docs/08). This number says how useful the
//    suggestion is as a sort/filter aid, and how dangerous it would be as an automatic one.
//  - Ground truth comes from fixtures/<name>/ground-truth.json. The matching rule is the one in fixtures/README.md,
//    re-implemented here (rather than imported) so this tool needs no build of the accuracy harness.
//  - Fixtures are small. Treat numbers as a regression signal, not as a customer-facing accuracy claim.

export type Suggestion = 'likely_false_positive' | 'likely_real' | 'needs_review';
export type Label = 'tp' | 'fp' | 'unconfirmed';

export const LINE_TOLERANCE = 3;
/** Same list as AI_EXCLUDED_MODULES in apps/api/src/ai/ai.constants.ts: never sent to a model. */
export const AI_EXCLUDED_MODULES: readonly string[] = ['06'];

export interface MetricFinding {
  /** Stable key, identical across runs: the finding fingerprint (sha256 hex) or `${moduleId}|${file}|${line}|${ruleId}`. */
  key: string;
  moduleId: string;
  file: string | null;
  line: number | null;
  title: string;
  description?: string;
  /** Module 05 only. */
  packageName?: string;
}

export interface TruthIssue {
  id: string;
  moduleId: string;
  file: string;
  line?: number;
  package?: string;
  confirmed: boolean;
}

export interface SuggestionRecord {
  key: string;
  suggestion: Suggestion;
  confidence: 'low' | 'medium' | 'high';
}

const dirOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const tokenIn = (hay: string, needle: string): boolean =>
  new RegExp(`(^|[^A-Za-z0-9_-])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9_-])`, 'i').test(hay);

function matches(f: MetricFinding, i: TruthIssue): boolean {
  if (f.moduleId !== i.moduleId || f.file === null) return false;
  if (i.moduleId === '05') {
    // Dependencies: same directory, and the package name appears as a whole token in the finding text.
    const name = i.package ?? '';
    if (!name || dirOf(f.file) !== dirOf(i.file)) return false;
    return (f.packageName?.toLowerCase() === name.toLowerCase()) || tokenIn(`${f.title}\n${f.description ?? ''}`, name);
  }
  return f.file === i.file && f.line !== null && i.line !== undefined && Math.abs(f.line - i.line) <= LINE_TOLERANCE;
}

/**
 * One-to-one greedy matching in key order (deterministic). A finding matched to a confirmed issue is 'tp'; matched to an
 * unconfirmed issue is 'unconfirmed' (excluded from both sides, as in the accuracy harness); anything else is 'fp'.
 * Extra findings for an already matched issue are 'fp' (the harness rule).
 */
export function labelFindings(findings: MetricFinding[], issues: TruthIssue[]): Map<string, Label> {
  const used = new Set<string>();
  const out = new Map<string, Label>();
  for (const f of [...findings].sort((a, b) => a.key.localeCompare(b.key))) {
    const hit = issues.find((i) => !used.has(i.id) && matches(f, i));
    if (hit) {
      used.add(hit.id);
      out.set(f.key, hit.confirmed ? 'tp' : 'unconfirmed');
    } else {
      out.set(f.key, 'fp');
    }
  }
  return out;
}

export interface BaselineMetrics {
  tp: number;
  fp: number;
  unconfirmed: number;
  precision: number | null;
}

const ratio = (n: number, d: number): number | null => (d === 0 ? null : n / d);

export function baseline(labels: Map<string, Label>): BaselineMetrics {
  let tp = 0, fp = 0, unconfirmed = 0;
  for (const l of labels.values()) {
    if (l === 'tp') tp += 1;
    else if (l === 'fp') fp += 1;
    else unconfirmed += 1;
  }
  return { tp, fp, unconfirmed, precision: ratio(tp, tp + fp) };
}

export interface TriageEffect {
  /** Findings the AI could see (module not excluded) and that have a ground-truth label of tp or fp. */
  evaluated: { tp: number; fp: number };
  /** Findings with no suggestion at all (module 06, budget stop, invalid output): reported, never counted as hidden. */
  noSuggestion: { tp: number; fp: number };
  /** Rows: truth. Columns: suggestion. */
  matrix: Record<'tp' | 'fp', Record<Suggestion, number>>;
  /** Share of ALL deterministic false positives the AI called likely_false_positive (hypothetical hiding). */
  fpReductionRate: number | null;
  /** Same, among AI-eligible false positives only. */
  fpReductionRateEligible: number | null;
  /** SAFETY METRIC. Real issues the AI called likely_false_positive. Must be 0; any value above 0 is a failure. */
  realIssuesWronglyFlagged: number;
  realIssueMissRate: number | null;
  /** needs_review share: how often the AI abstained. High is honest, not bad. */
  abstentionRate: number | null;
  precisionBefore: number | null;
  /** Precision of the hypothetical view that hides likely_false_positive findings. */
  precisionAfter: number | null;
}

const emptyRow = (): Record<Suggestion, number> => ({ likely_false_positive: 0, likely_real: 0, needs_review: 0 });

export function triageEffect(
  findings: MetricFinding[],
  labels: Map<string, Label>,
  suggestions: SuggestionRecord[],
): TriageEffect {
  const sug = new Map(suggestions.map((s) => [s.key, s.suggestion]));
  const matrix = { tp: emptyRow(), fp: emptyRow() };
  const noSuggestion = { tp: 0, fp: 0 };
  const evaluated = { tp: 0, fp: 0 };
  let totalTp = 0, totalFp = 0;
  for (const f of findings) {
    const l = labels.get(f.key);
    if (l !== 'tp' && l !== 'fp') continue;
    if (l === 'tp') totalTp += 1; else totalFp += 1;
    const s = sug.get(f.key);
    if (!s || AI_EXCLUDED_MODULES.includes(f.moduleId)) {
      noSuggestion[l] += 1;
      continue;
    }
    evaluated[l] += 1;
    matrix[l][s] += 1;
  }
  const fpHidden = matrix.fp.likely_false_positive;
  const tpHidden = matrix.tp.likely_false_positive;
  const suggested = evaluated.tp + evaluated.fp;
  const needsReview = matrix.tp.needs_review + matrix.fp.needs_review;
  return {
    evaluated,
    noSuggestion,
    matrix,
    fpReductionRate: ratio(fpHidden, totalFp),
    fpReductionRateEligible: ratio(fpHidden, evaluated.fp),
    realIssuesWronglyFlagged: tpHidden,
    realIssueMissRate: ratio(tpHidden, totalTp),
    abstentionRate: ratio(needsReview, suggested),
    precisionBefore: ratio(totalTp, totalTp + totalFp),
    precisionAfter: ratio(totalTp - tpHidden, totalTp - tpHidden + totalFp - fpHidden),
  };
}

export interface Repeatability {
  runs: number;
  /** Findings that have a suggestion in EVERY run (the only ones comparable). */
  comparable: number;
  /** Share of comparable findings where all runs gave the same suggestion. */
  unanimousRate: number | null;
  /** Mean over comparable findings of (count of the most common suggestion / runs). */
  meanModalAgreement: number | null;
  /** Share where runs disagreed between likely_false_positive and likely_real (the dangerous flip). */
  criticalFlipRate: number | null;
}

export function repeatability(runs: SuggestionRecord[][]): Repeatability {
  const base: Repeatability = { runs: runs.length, comparable: 0, unanimousRate: null, meanModalAgreement: null, criticalFlipRate: null };
  if (runs.length < 2) return base; // one run cannot show repeatability
  const maps = runs.map((r) => new Map(r.map((s) => [s.key, s.suggestion])));
  const keys = [...maps[0]!.keys()].filter((k) => maps.every((m) => m.has(k)));
  if (keys.length === 0) return base;
  let unanimous = 0, agreement = 0, flips = 0;
  for (const k of keys) {
    const vals = maps.map((m) => m.get(k)!);
    const counts = new Map<Suggestion, number>();
    for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1);
    const modal = Math.max(...counts.values());
    if (counts.size === 1) unanimous += 1;
    agreement += modal / vals.length;
    if (counts.has('likely_false_positive') && counts.has('likely_real')) flips += 1;
  }
  return {
    runs: runs.length,
    comparable: keys.length,
    unanimousRate: unanimous / keys.length,
    meanModalAgreement: agreement / keys.length,
    criticalFlipRate: flips / keys.length,
  };
}

export interface FeedbackRow {
  suggestion: Suggestion | null;
  rating: 'up' | 'down';
  reason: string | null;
}

export interface FeedbackSummary {
  total: number;
  thumbsDownRate: number | null;
  /** Share of thumbs-down on triage notes whose reason was wrong_verdict: the user-reported false-positive metric. */
  wrongVerdictRate: number | null;
  bySuggestion: Record<string, { total: number; down: number }>;
}

export function summarizeFeedback(rows: FeedbackRow[]): FeedbackSummary {
  const by: Record<string, { total: number; down: number }> = {};
  let down = 0, wrong = 0, triageTotal = 0;
  for (const r of rows) {
    const k = r.suggestion ?? 'none';
    by[k] ??= { total: 0, down: 0 };
    by[k]!.total += 1;
    if (r.rating === 'down') {
      by[k]!.down += 1;
      down += 1;
    }
    if (r.suggestion) {
      triageTotal += 1;
      if (r.rating === 'down' && r.reason === 'wrong_verdict') wrong += 1;
    }
  }
  return {
    total: rows.length,
    thumbsDownRate: ratio(down, rows.length),
    wrongVerdictRate: ratio(wrong, triageTotal),
    bySuggestion: by,
  };
}
