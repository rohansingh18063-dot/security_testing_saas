// Planned checks for the Phase 3d T2 modules, in the MODULE_CHECKS shape of packages/shared/src/checks.ts.
// The integrator merges T2_MODULE_CHECKS into MODULE_CHECKS (see phase37/integration/3d-t2-modules.md).
//
// Honesty rules these entries encode:
// - Every check here is derived from a module that really ran. A module that did not run makes its checks
//   'not_assessed' (never 'passed'), same as every other module.
// - "passed" means "no issues found in the assessed scope" (the languages listed in the module result), never
//   "secure". The API mapper (apps/api/src/t2/t2-checks.mapper.ts) turns a zero-finding result into 'not_assessed'
//   when part of the project's code is in a language these rules do not cover.
// - Module 12 is STATIC only. Running the customer's tests is Phase 4 and gated, so there is deliberately no
//   "tests pass" or "coverage measured" check here.
//
// Mandatory flags: the rule-based checks are mandatory for their module (a module with no assessed rule check
// cannot support a 'ready' verdict). Coverage import is optional: most repositories do not commit a report.
import type { ModulePlannedCheck } from './checks.js';
import type { CheckOutcome } from './outcome.js';

const c = (moduleId: string, checkId: string, name: string, mandatory: boolean): ModulePlannedCheck => ({
  moduleId,
  checkId,
  name,
  mandatory,
});

export const T2_MODULE_CHECKS: Record<string, ModulePlannedCheck[]> = {
  // Authentication and authorization (module 02): rule-based; route and ownership rules are hypotheses.
  '02': [c('02', 'authz_static_rules', 'Authentication and authorization code rules', true)],
  // Errors and logging (module 11)
  '11': [c('11', 'errors_logging_static_rules', 'Error handling and logging code rules', true)],
  // Reliability (module 19): timeouts, retries and idempotency hints, unbounded loops (hypotheses).
  '19': [c('19', 'reliability_static_rules', 'Reliability code rules', true)],
  // AI/LLM security (module 20)
  '20': [c('20', 'ai_security_static_rules', 'AI and LLM security code rules', true)],
  // Test audit, static (module 12)
  '12': [
    c('12', 'test_inventory', 'Test inventory', true),
    c('12', 'test_quality_static', 'Skipped, focused, empty and assertion-free tests', true),
    // The figure comes from a report committed to the repository. It is not measured by this audit.
    c('12', 'test_coverage_import', 'Coverage report import (reported by the repository, not measured)', false),
  ],
};

/** Check ids that belong to the semgrep rule pass of module 12 (everything except the inventory-only rule). */
export const TEST_AUDIT_INVENTORY_RULE_IDS: readonly string[] = ['t2-test-none-found'];

/** Module ids covered by this file, for the integrator's IMPLEMENTED_MODULES addition. */
export const T2_MODULE_IDS = ['02', '11', '19', '20', '12'] as const;

/** Rule folders (under rules/semgrep) per module, shared with the worker runner specs. */
export const T2_RULE_FOLDERS: Record<(typeof T2_MODULE_IDS)[number], string> = {
  '02': 'auth',
  '11': 'errors',
  '19': 'reliability',
  '20': 'ai-security',
  '12': 'test-audit',
};

// ---------------------------------------------------------------- API response shapes (GET /v1/security/t2/:moduleId)

/** One derived check of a T2 module (same fields as the overview's derived checks). */
export interface T2CheckDto {
  checkId: string;
  name: string;
  outcome: CheckOutcome;
  reasonCode: string | null;
  reason: string | null;
  mandatory: boolean;
}

/** An AI explanation. Always labelled, always tied to a real finding location, never carries severity or status. */
export interface T2AiHintDto {
  label: 'AI-generated';
  kind: 'explanation';
  ruleId: string;
  file: string;
  startLine: number;
  endLine: number;
  summary: string;
  confidence: 'low' | 'medium' | 'high';
}

/** Module 12 only: the static test inventory. Approximate by design; tests were NOT executed. */
export interface T2TestInventoryDto {
  approximate: true;
  truncated: boolean;
  testFiles: number;
  testFilesAnalysed: number;
  sourceFiles: number;
  testCases: number;
  suites: number;
  skipped: number;
  focused: number;
  todo: number;
  expectedFailures: number;
  worstFiles: { path: string; skipped: number; focused: number }[];
  testsExecuted: false;
  coverage:
    | { status: 'none_found' }
    | { status: 'unparseable'; format: string; file: string; reason: string }
    | { status: 'imported'; format: string; file: string; linePct: number; branchPct: number | null; verified: false; source: 'committed_report' };
}

export interface T2ModuleScopeProjectDto {
  projectId: string;
  projectName: string;
  auditId: string | null;
  auditFinishedAt: string | null;
  checks: T2CheckDto[];
  /** Languages the rules actually looked at in this audit. */
  languagesAssessed: string[];
  /** Languages present in the project that these rules do not cover. Never shown as passed. */
  unassessedLanguages: string[];
  /** Findings that are pattern-shaped leads rather than confirmed problems. */
  hypothesisCount: number;
  /** Plain-language scope sentence. Never says "secure"; says what was and was not looked at. */
  scopeStatement: string;
  /** Present only when AI assistance ran and produced validated hints. Cannot change findings or checks. */
  aiHints: T2AiHintDto[];
  /** Whether AI assistance ran for this audit: 'disabled' is the default (FEATURE_AI_ENABLED=false). */
  aiStatus: 'disabled' | 'ok' | 'failed' | 'unknown';
  testInventory: T2TestInventoryDto | null;
}

export interface T2ModuleScopeResponse {
  moduleId: string;
  projects: T2ModuleScopeProjectDto[];
}
