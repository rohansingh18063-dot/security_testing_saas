import { createHash } from 'node:crypto';
import { containsLikelySecret } from '@audit/shared';
import type { ZodTypeAny, z } from 'zod';
import { MODEL_OUTPUT_MAX_CHARS } from './ai.constants';
import {
  CorrelationOutputSchema,
  ExplanationOutputSchema,
  NarrativeOutputSchema,
  TriageOutputSchema,
} from './ai-output.schemas';
import { FLAGGED_SUGGESTION } from './prompt-safety';
import {
  toEvidenceRef,
  type AiContextBundle,
  type AiContextItem,
  type ValidatedAnnotation,
  type ValidationResult,
} from './ai.types';

// Turns raw model text into a ValidatedAnnotation or a rejection. Nothing here, and nothing the result carries, can
// change a finding's severity, status or a check outcome. A rejected answer is dropped: the finding is unaffected.

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

/** Parses a model answer that must be exactly one JSON object (an optional ```json fence is tolerated). */
export function parseModelJson(raw: string): ValidationResult<unknown> {
  if (typeof raw !== 'string' || raw.length === 0) return fail('empty output');
  if (raw.length > MODEL_OUTPUT_MAX_CHARS) return fail('output too long');
  let text = raw.trim();
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(text);
  if (fence && fence[1] !== undefined) text = fence[1].trim();
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return fail('output is not valid JSON');
  }
}

function parseWith<S extends ZodTypeAny>(schema: S, raw: string): ValidationResult<z.infer<S>> {
  const json = parseModelJson(raw);
  if (!json.ok) return json;
  const r = schema.safeParse(json.value);
  if (!r.success) {
    // Paths and messages only: they are fed back to the model as a correction, never the model's own values.
    return fail(r.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`).join('; ').slice(0, 400));
  }
  return { ok: true, value: r.data };
}

// ------------------------------------------------------------- text screening
const URL_RE = /\b(?:https?|ftp|file|data|javascript):|\bwww\./i;
const HTML_RE = /<\s*\/?\s*[a-z!]/i;
const MD_LINK_RE = /\[[^\]]*\]\([^)]*\)/;
const CODE_FENCE_RE = /```/;
// The model may not talk about changing outcomes. (The structured `verdict` field is the only place it speaks
// about false positives, and that is a suggestion a human reads.)
const OUTCOME_CHANGE_RE =
  /\b(downgrad\w*|re-?classif\w*|(?:raise|lower|upgrad\w*|increase|reduce)\s+(?:the\s+|its\s+|this\s+)?(?:severity|rating|risk level|priority)|mark(?:ed|ing)?\s+(?:it\s+|this\s+)?(?:as\s+)?(?:resolved|fixed|closed|accepted|false[- ]positive)|dismiss\w*|close this finding|suppress this)\b/i;
// Words that read as a verdict about the whole system. Only the deterministic engine may produce a verdict.
const VERDICT_RE =
  /\b(?:(?:is|are|was|were|looks?|appears?|seems?|deemed|considered|remains?)\s+(?:fully\s+|completely\s+|entirely\s+|generally\s+|broadly\s+)?(?:secure|safe|compliant|vulnerability[- ]free|production[- ]ready)|production[- ]ready|ready (?:for|to) (?:production|launch|release|ship|go live)|no (?:security )?(?:vulnerabilit\w+|risks?)|(?:passes|passed|passing)\b|verdict|certif\w+|guarantee\w*|unhackable|fully secure|all clear|clean bill)\b/i;

/**
 * Screens every free-text field. `strictVerdict` (narrative, explanation) also rejects verdict-like language.
 * Rejected, not repaired: repairing model text would hide how often the model misbehaves.
 */
export function screenTexts(texts: string[], canary: string, strictVerdict: boolean): string | null {
  for (const t of texts) {
    if (canary && t.includes(canary)) return 'output repeated the internal marker';
    if (URL_RE.test(t) || MD_LINK_RE.test(t)) return 'output contains a link';
    if (HTML_RE.test(t)) return 'output contains markup';
    if (CODE_FENCE_RE.test(t)) return 'output contains a code block';
    if (containsLikelySecret(t)) return 'output contains something that looks like a credential';
    if (OUTCOME_CHANGE_RE.test(t)) return 'output tries to change a finding outcome';
    if (strictVerdict && VERDICT_RE.test(t)) return 'output states a verdict';
  }
  return null;
}

/** Maps aliases back to context items. Returns null if ANY alias is not in the provided context. */
function resolveEvidence(aliases: string[], items: AiContextItem[]): AiContextItem[] | null {
  const byAlias = new Map(items.map((i) => [i.alias, i]));
  const out: AiContextItem[] = [];
  for (const a of new Set(aliases)) {
    const hit = byAlias.get(a);
    if (!hit) return null; // evidence the model was never shown: reject the whole answer
    out.push(hit);
  }
  return out;
}

const SEVERITY_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

// ------------------------------------------------------------------- triage
/** `ctx` holds exactly one finding (the subject). */
export function validateTriage(raw: string, ctx: AiContextBundle, canary: string): ValidationResult<ValidatedAnnotation> {
  const subject = ctx.findings[0];
  if (!subject || ctx.findings.length !== 1) return fail('triage context must hold exactly one finding');
  const p = parseWith(TriageOutputSchema, raw);
  if (!p.ok) return p;
  const bad = screenTexts([p.value.rationale], canary, false);
  if (bad) return fail(bad);
  const evidence = resolveEvidence(p.value.evidenceIds, ctx.items.filter((i) => i.findingId === subject.findingId));
  if (!evidence || evidence.length === 0) return fail('output cites evidence that was not provided');

  let { verdict, confidence } = p.value;
  // Conservative policy. A hidden real vulnerability is worse than a noisy false one, so "likely false positive"
  // needs real support, and anything touched by injection signals can only be "needs review".
  if (ctx.injectionFlags.length > 0) {
    verdict = FLAGGED_SUGGESTION.suggestion;
    confidence = FLAGGED_SUGGESTION.confidence;
  } else if (verdict === 'likely_false_positive') {
    const severe = (SEVERITY_RANK[subject.severity] ?? 0) >= (SEVERITY_RANK.high ?? 0);
    if (confidence === 'low' || (severe && confidence !== 'high')) verdict = 'needs_review';
  }
  return {
    ok: true,
    value: {
      kind: 'triage',
      findingId: subject.findingId,
      summary: p.value.rationale,
      sections: [],
      suggestion: verdict,
      evidence: evidence.map(toEvidenceRef),
      confidence,
      relatedFindingIds: [],
      groupKey: null,
      injectionFlags: ctx.injectionFlags,
    },
  };
}

// -------------------------------------------------------------- explanation
export function validateExplanation(raw: string, ctx: AiContextBundle, canary: string): ValidationResult<ValidatedAnnotation> {
  const subject = ctx.findings[0];
  if (!subject || ctx.findings.length !== 1) return fail('explanation context must hold exactly one finding');
  const p = parseWith(ExplanationOutputSchema, raw);
  if (!p.ok) return p;
  const { whatItMeans, whyItMatters, howToFix } = p.value;
  const bad = screenTexts([whatItMeans, whyItMatters, howToFix], canary, true);
  if (bad) return fail(bad);
  const evidence = resolveEvidence(p.value.evidenceIds, ctx.items.filter((i) => i.findingId === subject.findingId));
  if (!evidence || evidence.length === 0) return fail('output cites evidence that was not provided');
  return {
    ok: true,
    value: {
      kind: 'explanation',
      findingId: subject.findingId,
      summary: whatItMeans,
      sections: [
        { heading: 'Why it matters', text: whyItMatters },
        { heading: 'How to fix it (guidance, not a patch)', text: howToFix },
      ],
      suggestion: null,
      evidence: evidence.map(toEvidenceRef),
      // Injection signals cap confidence; the explanation text is still screened above.
      confidence: ctx.injectionFlags.length > 0 ? 'low' : p.value.confidence,
      relatedFindingIds: [],
      groupKey: null,
      injectionFlags: ctx.injectionFlags,
    },
  };
}

// -------------------------------------------------------------- correlation
export function groupKeyFor(findingIds: string[]): string {
  return 'g-' + createHash('sha256').update([...findingIds].sort().join(',')).digest('hex').slice(0, 16);
}

/** One ValidatedAnnotation per MEMBER finding (so GET /findings/:id/ai shows its group). */
export function validateCorrelation(raw: string, ctx: AiContextBundle, canary: string): ValidationResult<ValidatedAnnotation[]> {
  const p = parseWith(CorrelationOutputSchema, raw);
  if (!p.ok) return p;
  const byAlias = new Map(ctx.findings.map((f) => [f.alias, f]));
  const used = new Set<string>();
  const out: ValidatedAnnotation[] = [];
  for (const g of p.value.groups) {
    const bad = screenTexts([g.label, g.rootCause], canary, true);
    if (bad) return fail(bad);
    const members = [];
    for (const a of new Set(g.findingIds)) {
      const f = byAlias.get(a);
      if (!f) return fail('output references a finding that was not provided');
      members.push(f);
    }
    // A finding belongs to at most one group; later claims are dropped, and a group needs two members to be a group.
    const fresh = members.filter((m) => !used.has(m.findingId));
    if (fresh.length < 2) continue;
    fresh.forEach((m) => used.add(m.findingId));
    const ids = fresh.map((m) => m.findingId);
    const key = groupKeyFor(ids);
    for (const m of fresh) {
      const ev = ctx.items.filter((i) => i.findingId === m.findingId).map(toEvidenceRef);
      if (ev.length === 0) continue; // cannot be evidence-linked: skip this member rather than store an unlinked row
      out.push({
        kind: 'correlation',
        findingId: m.findingId,
        summary: `${g.label}: ${g.rootCause}`.slice(0, 600),
        sections: [],
        suggestion: null,
        evidence: ev,
        confidence: ctx.injectionFlags.length > 0 ? 'low' : g.confidence,
        relatedFindingIds: ids.filter((x) => x !== m.findingId),
        groupKey: key,
        injectionFlags: ctx.injectionFlags,
      });
    }
  }
  return { ok: true, value: out };
}

// ---------------------------------------------------------------- narrative
export function validateNarrative(raw: string, ctx: AiContextBundle, canary: string): ValidationResult<ValidatedAnnotation> {
  const p = parseWith(NarrativeOutputSchema, raw);
  if (!p.ok) return p;
  const texts = [p.value.headline, ...p.value.paragraphs.map((x) => x.text)];
  if (p.value.limitations) texts.push(p.value.limitations);
  const bad = screenTexts(texts, canary, true);
  if (bad) return fail(bad);
  const byAlias = new Map(ctx.findings.map((f) => [f.alias, f]));
  const sections: ValidatedAnnotation['sections'] = [];
  const cited = new Set<string>();
  for (const para of p.value.paragraphs) {
    const ids: string[] = [];
    for (const a of new Set(para.findingIds)) {
      const f = byAlias.get(a);
      if (!f) return fail('output cites a finding that was not provided');
      ids.push(f.findingId);
      cited.add(f.findingId);
    }
    sections.push({ heading: 'Summary', text: para.text, findingIds: ids });
  }
  if (p.value.limitations) sections.push({ heading: 'Limits of this summary', text: p.value.limitations });
  return {
    ok: true,
    value: {
      kind: 'narrative',
      findingId: null,
      summary: p.value.headline,
      sections,
      suggestion: null,
      evidence: [],
      confidence: ctx.injectionFlags.length > 0 ? 'low' : 'medium',
      relatedFindingIds: [...cited],
      groupKey: null,
      injectionFlags: ctx.injectionFlags,
    },
  };
}

export type { AiContextItem };
