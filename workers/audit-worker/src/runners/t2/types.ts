import type { NormalizedFinding } from '@audit/shared';
import type { ModuleRunContext } from '../../runner.js';

/**
 * Phase 3d: the T2 modules. Deterministic rules own every finding, severity and check outcome.
 *   02 AuthN/Z, 11 Errors and logging, 19 Reliability, 20 AI/LLM security, 12 Test audit (static only).
 * Optional AI assistance can only EXPLAIN findings that already exist (see ai-assist.ts). It is OFF by default.
 */
export type T2ModuleId = '02' | '11' | '19' | '20' | '12';

/** Languages the T2 rule packs cover. Everything else is reported as unassessed, never as clean. */
export type T2SupportedLanguage = 'javascript' | 'typescript' | 'python';

export interface T2ModuleSpec {
  moduleId: T2ModuleId;
  /** Folder under RULES_DIR (default ./rules/semgrep) mounted read-only at /rules for this module. */
  rulesSubdir: string;
  /** Test files are the SUBJECT of module 12; for every other module findings in test paths are dropped. */
  keepTestPaths: boolean;
  /** Short name for logs. */
  label: string;
  /** Extra static pass that runs before semgrep (module 12 inventory). Must not execute workspace code. */
  prePass?: (ctx: ModuleRunContext, workspaceDir: string) => Promise<T2PrePassResult>;
}

export interface T2PrePassResult {
  /** Findings the pre-pass produced itself (ruleId must start with 't2-'). */
  findings: NormalizedFinding[];
  scanner: string;
  scannerVersion: string;
  /** Merged into the module result summary (counts and facts only, never file contents). */
  summary: Record<string, unknown>;
}

/**
 * Metadata-only description of a finding handed to an optional AI helper.
 * There is deliberately NO source text, snippet or message here: the helper cannot see code, so no secret can reach
 * a model through this interface. A real helper may fetch redacted context through LlmGatewayService (Phase 3a).
 */
export interface T2AiHintInput {
  moduleId: T2ModuleId;
  ruleId: string;
  file: string | null;
  line: number | null;
  endLine: number | null;
  hypothesis: boolean;
}

/** A validated hint. Always labelled, always tied to a real finding location, can carry no severity or status. */
export interface T2AiHint {
  label: 'AI-generated';
  kind: 'explanation';
  ruleId: string;
  file: string;
  startLine: number;
  endLine: number;
  summary: string;
  confidence: 'low' | 'medium' | 'high';
}

/**
 * The only door AI assistance has into a T2 runner. Injected by the worker composition root; absent by default.
 * Returned values are UNTRUSTED and are re-validated by collectAiHints (unknown keys are dropped).
 */
export interface T2AiAssist {
  suggest(inputs: T2AiHintInput[], signal: AbortSignal): Promise<unknown[]>;
}

export interface T2AiAssistSummary {
  label: 'AI-generated';
  /** disabled: flag off or no helper injected. ok: hints validated. failed: helper threw (no effect on findings). */
  status: 'disabled' | 'ok' | 'failed';
  /** Hints dropped because they were malformed or pointed at no real finding. */
  dropped: number;
  hints: T2AiHint[];
}
