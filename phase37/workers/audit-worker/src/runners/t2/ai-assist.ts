import type { NormalizedFinding } from '@audit/shared';
import type { T2AiAssist, T2AiAssistSummary, T2AiHint, T2AiHintInput, T2ModuleId } from './types.js';

/**
 * Optional AI assistance hook for the T2 runners.
 *
 * Hard rules enforced HERE (not trusted to the helper):
 * - default off: needs FEATURE_AI_ENABLED === 'true' AND an injected helper;
 * - the helper receives metadata only (rule id, path, lines), never source text;
 * - its output is re-validated: only whitelisted keys survive, so a hint can never carry a severity, status or
 *   check outcome; every hint must point at a finding this run actually produced;
 * - a throwing helper changes nothing (status 'failed'); findings are posted before and independently of hints;
 * - prompt-injection text in customer code has no path into this function: no code reaches it.
 */

const MAX_HINTS = 50;
const MAX_SUMMARY = 500;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]+/g;

export function aiAssistEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FEATURE_AI_ENABLED === 'true';
}

export function hintInputsFrom(moduleId: T2ModuleId, findings: NormalizedFinding[], hypothesisByRule: (ruleId: string) => boolean): T2AiHintInput[] {
  return findings.slice(0, MAX_HINTS).map((f) => ({
    moduleId,
    ruleId: f.ruleId,
    file: f.file ?? null,
    line: f.line ?? null,
    endLine: f.endLine ?? f.line ?? null,
    hypothesis: hypothesisByRule(f.ruleId),
  }));
}

/** Pure validator, exported for tests. Unknown shapes are dropped, never repaired. */
export function validateHints(raw: unknown[], findings: NormalizedFinding[]): { hints: T2AiHint[]; dropped: number } {
  const hints: T2AiHint[] = [];
  let dropped = 0;
  for (const item of raw.slice(0, MAX_HINTS * 2)) {
    if (hints.length >= MAX_HINTS) {
      dropped += 1;
      continue;
    }
    const o = item as Record<string, unknown> | null;
    const ruleId = typeof o?.ruleId === 'string' ? o.ruleId : '';
    const file = typeof o?.file === 'string' ? o.file : '';
    const startLine = typeof o?.startLine === 'number' && Number.isInteger(o.startLine) ? o.startLine : -1;
    const endLine = typeof o?.endLine === 'number' && Number.isInteger(o.endLine) ? o.endLine : startLine;
    const summaryRaw = typeof o?.summary === 'string' ? o.summary : '';
    const summary = summaryRaw.replace(CONTROL_RE, ' ').trim().slice(0, MAX_SUMMARY);
    // Evidence link: the hint must sit inside the line range of a finding of the same rule and file.
    const linked = findings.some(
      (f) =>
        f.ruleId === ruleId &&
        (f.file ?? '') === file &&
        typeof f.line === 'number' &&
        startLine >= f.line &&
        endLine <= (f.endLine ?? f.line) &&
        endLine >= startLine,
    );
    if (!linked || summary === '') {
      dropped += 1;
      continue;
    }
    const c = o?.confidence;
    hints.push({
      label: 'AI-generated', // fixed by us, whatever the helper said
      kind: 'explanation',
      ruleId,
      file,
      startLine,
      endLine,
      summary,
      confidence: c === 'high' || c === 'medium' ? c : 'low',
    });
  }
  return { hints, dropped };
}

export async function collectAiHints(
  moduleId: T2ModuleId,
  ai: T2AiAssist | undefined,
  findings: NormalizedFinding[],
  signal: AbortSignal,
  hypothesisByRule: (ruleId: string) => boolean,
  env: NodeJS.ProcessEnv = process.env,
): Promise<T2AiAssistSummary> {
  const off: T2AiAssistSummary = { label: 'AI-generated', status: 'disabled', dropped: 0, hints: [] };
  if (!ai || !aiAssistEnabled(env) || findings.length === 0) return off;
  try {
    const raw = await ai.suggest(hintInputsFrom(moduleId, findings, hypothesisByRule), signal);
    if (!Array.isArray(raw)) return { label: 'AI-generated', status: 'failed', dropped: 0, hints: [] };
    const { hints, dropped } = validateHints(raw, findings);
    return { label: 'AI-generated', status: 'ok', dropped, hints };
  } catch {
    // Error text is not forwarded (it could quote model or provider output).
    return { label: 'AI-generated', status: 'failed', dropped: 0, hints: [] };
  }
}
