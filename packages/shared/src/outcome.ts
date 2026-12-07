// Check outcome model (Doc 09 section 1, Doc 06 check_results, Doc 07 CheckOutcome).
// "Passed" is never the same as "not checked": the five states stay distinct everywhere.

import type { ModuleId } from './finding.js';

export const CHECK_OUTCOMES = ['passed', 'failed', 'not_assessed', 'not_applicable', 'error'] as const;
export type CheckOutcome = (typeof CHECK_OUTCOMES)[number];

/** Why a check did not produce passed/failed. Extend additively. */
export const REASON_CODES = [
  'no_live_target',
  'unsupported_framework',
  'mode_b_disabled',
  'scanner_error',
  'needs_manual_evidence',
  // Sprint 3 (audit plan / orchestration)
  'module_not_implemented',
  'not_selected',
  'stack_not_applicable',
  'live_scans_disabled',
  'detection_pending',
  // Sprint 4 (secrets)
  'no_git_history_in_upload',
  // Sprint 5 (dependencies)
  'no_lockfile',
  'vuln_db_missing',
  'vuln_db_stale',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export interface CheckResult {
  moduleId: ModuleId;
  checkId: string;
  outcome: CheckOutcome;
  reasonCode?: ReasonCode;
  /** Mandatory checks must all be assessed before a score of 100 is possible. */
  mandatory: boolean;
}

/** Outcomes that count as "assessed": the check actually produced a verdict. */
export function isAssessed(outcome: CheckOutcome): boolean {
  return outcome === 'passed' || outcome === 'failed';
}
