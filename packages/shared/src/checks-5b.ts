import type { ModulePlannedCheck } from './checks.js';
import type { CheckOutcome } from './outcome.js';
import type { LiveResultStatus, LiveTool } from './live-results.js';

/**
 * Planned checks staged by 5b-live-runners, in the MODULE_CHECKS shape (the integrator merges them into
 * MODULE_CHECKS in checks.ts). Module ids follow docs/12: 07 Runtime, 08 Load, 15 Frontend accessibility.
 *
 * Every live check is NON-mandatory: live testing is opt-in per org and behind gate G5, so its absence must not
 * block a score. It still always gets an outcome row: not_assessed (with a reason) when nothing ran, never
 * passed. TODO(integrator): confirm non-mandatory with docs/09 once the readiness engine (6) reads it.
 */
const c = (moduleId: string, checkId: string, name: string, mandatory: boolean): ModulePlannedCheck => ({
  moduleId,
  checkId,
  name,
  mandatory,
});

export const MODULE_CHECKS_5B: Record<string, ModulePlannedCheck[]> = {
  '07': [
    c('07', 'runtime_lighthouse', 'Page-load measurements (Lighthouse)', false),
    c('07', 'runtime_zap_baseline', 'Passive web security baseline (ZAP)', false),
  ],
  '08': [c('08', 'load_k6', 'Load test within safe limits (k6)', false)],
  '15': [c('15', 'frontend_axe_live', 'Accessibility of crawled pages (axe)', false)],
};

/** Which check each live tool decides. */
export const LIVE_TOOL_CHECK: Readonly<Record<LiveTool, { moduleId: string; checkId: string }>> = Object.freeze({
  lighthouse: { moduleId: '07', checkId: 'runtime_lighthouse' },
  zap_baseline: { moduleId: '07', checkId: 'runtime_zap_baseline' },
  playwright_axe: { moduleId: '15', checkId: 'frontend_axe_live' },
  k6: { moduleId: '08', checkId: 'load_k6' },
});

export interface LiveCheckOutcome {
  outcome: CheckOutcome;
  reasonCode?: string;
  /** Plain-language reason shown with not_assessed / error. */
  reason?: string;
}

/**
 * Pure outcome rule shared by the runners and the API.
 *  - nothing ran (unavailable / killed with no data) -> not_assessed, never passed
 *  - tool crashed or output unparsable -> error
 *  - ran and found issues -> failed
 *  - ran, produced data, no issues -> passed, which the UI words as "no issues found in what was tested",
 *    never "secure" or "fast enough for production"
 * A partial run (killed / aborted) that found no issues is NOT passed: the scope was cut short.
 */
export function deriveLiveCheckOutcome(i: {
  status: LiveResultStatus;
  reasonCode?: string | null;
  issueCount: number;
  /** measurements + pages (+ load) actually stored. 0 with status completed means nothing was assessed. */
  dataPoints: number;
}): LiveCheckOutcome {
  if (i.status === 'unavailable') {
    return {
      outcome: 'not_assessed',
      reasonCode: i.reasonCode ?? 'live_runner_unavailable',
      reason: 'The live check could not start (tool, target or permission missing), so nothing was tested.',
    };
  }
  if (i.status === 'failed') {
    return { outcome: 'error', reasonCode: 'scanner_error', reason: 'The live tool failed before it produced usable results.' };
  }
  if (i.issueCount > 0) return { outcome: 'failed' };
  if (i.status === 'killed' || i.status === 'aborted_error_rate') {
    return {
      outcome: 'not_assessed',
      reasonCode: i.status === 'killed' ? 'live_run_stopped' : 'load_aborted_error_rate',
      reason: 'The run was stopped early, so the tested scope is incomplete. Partial numbers are shown but nothing is marked as passed.',
    };
  }
  if (i.dataPoints === 0) {
    return { outcome: 'not_assessed', reasonCode: 'no_data_collected', reason: 'The tool finished but collected no data.' };
  }
  return { outcome: 'passed' };
}
