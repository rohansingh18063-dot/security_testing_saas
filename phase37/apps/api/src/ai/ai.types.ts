import type { AiEvidenceRef } from '@audit/shared';

/** One piece of context shown to the model, addressable by alias (E1, E2, ...). */
export interface AiContextItem {
  alias: string;
  findingId: string;
  file: string;
  startLine: number;
  endLine: number;
  /** Already screened: no likely secrets. This exact text is what snippetHash covers. */
  text: string;
  snippetHash: string;
}

/** Facts about one finding, as stored by the deterministic engine. Read-only inputs for the prompt. */
export interface AiFindingFacts {
  alias: string; // F1, F2, ...
  findingId: string;
  auditFindingId: string | null;
  moduleId: string;
  ruleId: string;
  title: string;
  description: string | null;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  confidence: 'confirmed' | 'likely' | 'potential' | 'fp_candidate';
  status: string;
  filePath: string | null;
  line: number | null;
  endLine: number | null;
  cwe: string[];
}

/** Everything one model call is allowed to talk about. Validation compares model output against this. */
export interface AiContextBundle {
  findings: AiFindingFacts[];
  items: AiContextItem[];
  /** Injection pattern NAMES found in the untrusted text (never the text). */
  injectionFlags: string[];
}

export function toEvidenceRef(i: AiContextItem): AiEvidenceRef {
  return { file: i.file, startLine: i.startLine, endLine: i.endLine, snippetHash: i.snippetHash };
}

/** A validated annotation ready to be stored. Note what is NOT here: severity, status, outcome. */
export interface ValidatedAnnotation {
  kind: 'triage' | 'explanation' | 'correlation' | 'narrative';
  findingId: string | null;
  summary: string;
  sections: { heading: string; text: string; findingIds?: string[] }[];
  suggestion: 'likely_false_positive' | 'likely_real' | 'needs_review' | null;
  evidence: AiEvidenceRef[];
  confidence: 'low' | 'medium' | 'high';
  relatedFindingIds: string[];
  groupKey: string | null;
  injectionFlags: string[];
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; reason: string };
