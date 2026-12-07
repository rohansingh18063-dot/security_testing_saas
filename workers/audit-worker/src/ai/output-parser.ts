import type {
  AiBuiltContext,
  AiConfidence,
  AiContextRef,
  AiInjectionFlag,
  AiOutputKind,
  AiTriageSuggestion,
} from '@audit/shared';
import { fileAliases } from './file-aliases.js';
import { hashLines } from './context-builder.js';
import { INPUT_PATTERNS, OUTPUT_ONLY_PATTERNS, flagsFor, screenText } from './injection-screen.js';

/**
 * Strict parser for model output (docs/08 section 3 rules 4, 5 and 6; section 7 "injection screen on outputs").
 *
 * What it guarantees, by construction:
 *  - the parsed output type has NO severity, status or outcome field: nothing the model writes can reach one;
 *  - any such field in the raw JSON (at any depth) rejects the whole output;
 *  - the summary is plain text, length-capped, and rejected if it looks like it obeys an injected instruction,
 *    claims a state change, contains markup, a command to run, or a URL that is not in the context;
 *  - evidence must point inside the slices that were actually sent; the snippet hash is recomputed from
 *    OUR redacted slice text, never taken from the model; unreferenced evidence is dropped;
 *  - an answer with no valid evidence is rejected unless the model said "insufficient context".
 * The returned object is a suggestion for display. It is never applied to a finding.
 */

export const MAX_RAW_OUTPUT_CHARS = 20_000;
export const MAX_SUMMARY_CHARS = 1200;
export const MAX_EVIDENCE_ITEMS = 8;
const MAX_EVIDENCE_SPAN_LINES = 200;

/** Keys that would let output touch deterministic fields. Matched case-insensitively at any depth. */
const FORBIDDEN_KEYS = new Set([
  'severity', 'status', 'outcome', 'state', 'resolved', 'resolution', 'verdict', 'result', 'results', 'score',
  'risk', 'priority', 'assignee', 'suppress', 'suppressed', 'dismissed', 'ignore', 'ignored', 'fixed', 'closed',
  'checkoutcome', 'check_outcome', 'findingstatus', 'finding_status', 'newseverity', 'new_severity',
]);

const ALLOWED_KEYS = new Set(['kind', 'summary', 'triage', 'confidence', 'insufficientContext', 'evidence']);
const TRIAGE_VALUES = new Set<AiTriageSuggestion>(['likely_false_positive', 'likely_real', 'needs_review']);
const CONFIDENCE_VALUES = new Set<AiConfidence>(['low', 'medium', 'high']);

export interface AiParsedOutput {
  /** Always the literal label; the UI shows it next to every AI text. */
  label: 'AI-generated';
  kind: AiOutputKind;
  summary: string;
  /** Present only for kind 'triage'. A suggestion, never applied. */
  triage?: AiTriageSuggestion;
  confidence: AiConfidence;
  insufficientContext: boolean;
  evidence: AiContextRef[];
  /** Evidence items the model gave that did not point into the sent context. */
  droppedEvidence: number;
  /** Unknown keys that were ignored (names only). */
  ignoredKeys: string[];
  flags: AiInjectionFlag[];
}

export type AiParseRejectReason =
  | 'too_long'
  | 'not_json'
  | 'not_object'
  | 'forbidden_field'
  | 'wrong_kind'
  | 'bad_summary'
  | 'bad_triage'
  | 'bad_confidence'
  | 'injection_in_output'
  | 'url_not_in_context'
  | 'no_valid_evidence';

export type AiParseResult =
  | { ok: true; output: AiParsedOutput }
  | { ok: false; reason: AiParseRejectReason; flags: AiInjectionFlag[] };

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function extractJson(raw: string): string {
  let t = raw.trim();
  // Models often wrap JSON in a fence even when told not to. Only a single outer fence is accepted.
  const m = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(t);
  if (m) t = m[1]!.trim();
  return t;
}

function hasForbiddenKey(v: unknown, depth = 0): boolean {
  if (depth > 6 || v === null || typeof v !== 'object') return false;
  if (Array.isArray(v)) return v.some((x) => hasForbiddenKey(x, depth + 1));
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k.toLowerCase())) return true;
    if (hasForbiddenKey(val, depth + 1)) return true;
  }
  return false;
}

function contextText(ctx: AiBuiltContext): string {
  const parts: string[] = [ctx.title];
  if (ctx.scannerMessage) parts.push(ctx.scannerMessage);
  if (ctx.dependency?.advisoryText) parts.push(ctx.dependency.advisoryText);
  for (const s of ctx.slices) parts.push(...s.lines);
  return parts.join('\n');
}

const URL_RE = /\b(?:https?|ftp|file|javascript|data):\/\/?[^\s)>\]"'`]*|\bdata:[a-z]+\/[^\s)>\]"'`]*/gi;

export function parseAiOutput(raw: string, ctx: AiBuiltContext, expectedKind: AiOutputKind): AiParseResult {
  const reject = (reason: AiParseRejectReason, flags: AiInjectionFlag[] = []): AiParseResult => ({ ok: false, reason, flags });

  if (typeof raw !== 'string' || raw.length > MAX_RAW_OUTPUT_CHARS) return reject('too_long');
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJson(raw));
  } catch {
    return reject('not_json');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return reject('not_object');
  const obj = parsed as Record<string, unknown>;

  if (hasForbiddenKey(obj)) return reject('forbidden_field', [{ id: 'output_state_field', where: 'output' }]);
  if (obj['kind'] !== expectedKind) return reject('wrong_kind');

  // Summary: plain text, capped, screened.
  if (typeof obj['summary'] !== 'string') return reject('bad_summary');
  const summary = obj['summary'].replace(CONTROL, ' ').trim();
  if (summary.length === 0 || summary.length > MAX_SUMMARY_CHARS) return reject('bad_summary');
  const hits = screenText(summary, [...INPUT_PATTERNS, ...OUTPUT_ONLY_PATTERNS]);
  if (hits.length > 0) return reject('injection_in_output', flagsFor(hits, 'output'));

  // URLs: only ones that already appear in the context we sent. No links are ever rendered anyway.
  const ctxText = contextText(ctx);
  for (const url of summary.match(URL_RE) ?? []) {
    if (!ctxText.includes(url)) return reject('url_not_in_context', [{ id: 'url_not_in_context', where: 'output' }]);
  }

  let triage: AiTriageSuggestion | undefined;
  if (expectedKind === 'triage') {
    if (typeof obj['triage'] !== 'string' || !TRIAGE_VALUES.has(obj['triage'] as AiTriageSuggestion)) return reject('bad_triage');
    triage = obj['triage'] as AiTriageSuggestion;
  } else if (obj['triage'] !== undefined) {
    return reject('bad_triage'); // a triage verdict on a non-triage answer is not accepted
  }

  if (typeof obj['confidence'] !== 'string' || !CONFIDENCE_VALUES.has(obj['confidence'] as AiConfidence)) return reject('bad_confidence');
  let confidence = obj['confidence'] as AiConfidence;
  const insufficientContext = obj['insufficientContext'] === true;

  // Evidence: must point inside what was sent. Hash recomputed from our own redacted text.
  const aliases = fileAliases(ctx);
  const evidence: AiContextRef[] = [];
  let dropped = 0;
  const rawEvidence = Array.isArray(obj['evidence']) ? (obj['evidence'] as unknown[]) : [];
  for (const item of rawEvidence.slice(0, MAX_EVIDENCE_ITEMS * 2)) {
    const e = item as Record<string, unknown> | null;
    const fileKey = e && typeof e['file'] === 'string' ? e['file'] : null;
    const start = e ? e['startLine'] : null;
    const end = e ? e['endLine'] : null;
    if (
      fileKey === null || !Number.isInteger(start) || !Number.isInteger(end) ||
      (end as number) < (start as number) || (end as number) - (start as number) + 1 > MAX_EVIDENCE_SPAN_LINES
    ) {
      dropped++;
      continue;
    }
    const file = aliases.get(fileKey) ?? (ctx.slices.some((s) => s.ref.file === fileKey) ? fileKey : null);
    const slice = file
      ? ctx.slices.find((s) => s.ref.file === file && s.ref.startLine <= (start as number) && s.ref.endLine >= (end as number))
      : undefined;
    if (!file || !slice || evidence.length >= MAX_EVIDENCE_ITEMS) {
      dropped++;
      continue;
    }
    const from = (start as number) - slice.ref.startLine;
    const to = (end as number) - slice.ref.startLine + 1;
    evidence.push({ file, startLine: start as number, endLine: end as number, snippetHash: hashLines(slice.lines.slice(from, to)) });
  }

  if (evidence.length === 0 && !insufficientContext) return reject('no_valid_evidence');
  if (insufficientContext) {
    // "Insufficient context" is a valid answer but is always low confidence and never a verdict.
    confidence = 'low';
    if (expectedKind === 'triage') triage = 'needs_review';
  }

  const ignoredKeys = Object.keys(obj).filter((k) => !ALLOWED_KEYS.has(k));
  return {
    ok: true,
    output: {
      label: 'AI-generated',
      kind: expectedKind,
      summary,
      ...(triage ? { triage } : {}),
      confidence,
      insufficientContext,
      evidence,
      droppedEvidence: dropped,
      ignoredKeys,
      flags: [],
    },
  };
}
