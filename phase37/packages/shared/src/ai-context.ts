// Phase 3b: shared types and hard caps for the AI context builder (docs/08 section 4).
// Pure types plus one constant object: no runtime dependencies, safe for api, worker and web.
//
// The worker builds an AiBuiltContext from a deterministic finding. Everything in it is already redacted
// (secrets, PII), length-capped and screened for prompt-injection text. It is DATA for the model, never
// instructions, and nothing the model returns can change a finding (see ai-output parser in the worker).

/** Evidence pointer. Structurally identical to 3a's ContextRef (llm.ts) and 3c's EvidenceRef. */
export interface AiContextRef {
  /** Repo-relative, forward-slash path (already validated by safeRelPath). */
  file: string;
  /** 1-based, inclusive. */
  startLine: number;
  endLine: number;
  /** sha256 hex over the REDACTED slice text (never over raw text: a hash of a secret is a dictionary-attack oracle). */
  snippetHash: string;
}

/** Hard caps. Changing a number here changes prompt cost and the redaction/injection surface: review both. */
export const AI_CONTEXT_LIMITS = {
  /** Lines kept around the finding when no AST range is available. */
  windowRadiusLines: 25,
  /** Max lines in one slice (an enclosing function longer than this is cut around the finding). */
  maxSliceLines: 120,
  /** Lines kept on each side of the finding when a slice is cut to maxSliceLines. */
  cutRadiusLines: 50,
  /** Per-line cap. Minified or generated lines are cut here (the cut text is NOT sent). */
  maxLineChars: 300,
  /** Max characters in one slice. */
  maxSliceChars: 6000,
  /** Max lines of imports shown. */
  maxImportLines: 20,
  /** Max slices per context (primary + imports + trace). */
  maxSlices: 6,
  /** Max characters over all slices. */
  maxContextChars: 12000,
  /** Files bigger than this are not read for AI context at all. */
  maxFileBytes: 512 * 1024,
  /** Files with more characters than this are not parsed (line window instead). */
  maxParseChars: 300 * 1024,
  maxScannerMessageChars: 400,
  maxAdvisoryChars: 1500,
  maxTitleChars: 200,
  maxDependencyNameChars: 214,
} as const;

export type AiContextSliceRole = 'primary' | 'imports' | 'trace';
/** How the slice range was chosen. 'line_window' is the honest fallback, never presented as a parsed range. */
export type AiContextParseMode = 'ast' | 'ast_partial' | 'line_window';

/** Why a context could not be built at all. */
export type AiBlockReason = 'secret_finding' | 'unsafe_path' | 'no_context';

export type AiOmissionReason =
  | 'size_cap'
  | 'slice_cap'
  | 'unreadable'
  | 'too_large'
  | 'binary'
  | 'unsafe_path'
  | 'sensitive_file'
  | 'anchor_out_of_range'
  | 'long_line_truncated'
  | 'callers_callees_not_indexed';

/** What was left out, so the model (and the UI) can say "insufficient context" truthfully. */
export interface AiContextOmission {
  reason: AiOmissionReason;
  file?: string;
  detail?: string;
}

/** A suspected prompt-injection hit. Never carries the matched text itself. */
export interface AiInjectionFlag {
  id: string;
  where: 'slice' | 'path' | 'scanner_message' | 'dependency' | 'advisory' | 'title' | 'output';
  file?: string;
  /** 1-based line in the file (slices) when known. */
  line?: number;
}

export interface AiContextSliceDto {
  ref: AiContextRef;
  role: AiContextSliceRole;
  language: string | null;
  parse: AiContextParseMode;
  /** Path as shown to the model: the real path, or '[path withheld]' when the path itself looked hostile. */
  displayPath: string;
  /** Redacted, screened text, one array item per source line (line number = ref.startLine + index). */
  lines: string[];
  truncated: boolean;
  redactedCount: number;
}

export interface AiDependencyContext {
  name: string;
  version: string;
  advisoryId: string | null;
  advisoryText: string | null;
}

export interface AiBuiltContext {
  findingId: string;
  slices: AiContextSliceDto[];
  dependency: AiDependencyContext | null;
  /** Scanner-produced message text (derived from the repo, so untrusted). Null when absent or hostile. */
  scannerMessage: string | null;
  /** Finding title, cleaned. Untrusted for the same reason. */
  title: string;
  omitted: AiContextOmission[];
  injectionFlags: AiInjectionFlag[];
  redactedCount: number;
  totalChars: number;
  blocked: AiBlockReason | null;
}

/** Finding fields the builder needs. Mapped from the deterministic engine's finding, never from AI output. */
export interface AiFindingInput {
  id: string;
  ruleId: string;
  module: string;
  title: string;
  /** 'secret' findings are never sent to a model (blocked: secret_finding). */
  category: 'code' | 'dependency' | 'secret' | 'config' | 'other';
  file: string | null;
  startLine: number | null;
  endLine: number | null;
  scannerMessage?: string | null;
  dependency?: { name: string; version: string; advisoryId?: string | null; advisoryText?: string | null } | null;
  /** Extra deterministic trace steps (entry point -> handler -> data access). */
  traceRefs?: { file: string; startLine: number; endLine: number }[];
}

export type AiOutputKind = 'triage' | 'explanation' | 'correlation' | 'narrative';
/** Suggestion shown beside the deterministic status. Never applied automatically. */
export type AiTriageSuggestion = 'likely_false_positive' | 'likely_real' | 'needs_review';
export type AiConfidence = 'low' | 'medium' | 'high';
