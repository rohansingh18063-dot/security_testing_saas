// Git history scan contract (Phase 2, workstream A). Pure helpers shared by the worker (which writes history
// findings and the run summary) and the API (which derives the check 'secrets_in_git_history' from them), so
// both sides agree on wording, rule ids and outcome rules.
//
// Honesty rule (D-2026-15): the check is 'passed' or 'failed' ONLY when a history scan really ran over a stored
// bundle. No bundle -> 'not_assessed'. A scan that broke -> 'error'. It is never 'passed' by default.
import type { CheckOutcome } from './outcome.js';

/** Rule ids of history findings start with this, so the API can count file findings and history findings apart. */
export const GIT_HISTORY_RULE_PREFIX = 'hist-';
const RULE_ID_MAX = 40; // FindingsIngestRequestSchema: /^[a-z0-9][a-z0-9-]{0,39}$/

export function isGitHistoryRuleId(ruleId: string): boolean {
  return ruleId.startsWith(GIT_HISTORY_RULE_PREFIX);
}

/** 'aws-access-token' -> 'hist-aws-access-token' (cut to the 40 characters the schema allows). */
export function historyRuleId(baseRuleId: string): string {
  return `${GIT_HISTORY_RULE_PREFIX}${baseRuleId}`.slice(0, RULE_ID_MAX);
}

export function historyTitle(baseTitle: string): string {
  return `${baseTitle} (git history)`;
}

/**
 * Fixed description. It may name the SHORT commit id (7 hex characters): a commit id is not a secret.
 * It must never contain the full 40-hex id, because the shared masking filter (containsLikelySecret) treats a
 * 20+ character mixed letter/digit run as a credential and the API would reject the finding.
 */
export function historyDescription(commit: string | null): string {
  const where = commit !== null && /^[0-9a-f]{40}$/.test(commit) ? `in git history (commit ${commit.slice(0, 7)})` : 'in git history';
  return (
    `Possible hard-coded secret found ${where}. The value is never stored. ` +
    'It may already be removed from the current files or rotated; if it was ever real, treat it as exposed and rotate it.'
  );
}

export const GIT_HISTORY_STATUSES = ['assessed', 'no_history', 'failed'] as const;
export type GitHistoryStatus = (typeof GIT_HISTORY_STATUSES)[number];

/** What the secrets runner stores in the module's result_summary about the history scan. */
export interface GitHistorySummary {
  /** true only when the scan ran to the end over a stored bundle. */
  gitHistoryAssessed: boolean;
  gitHistoryStatus: GitHistoryStatus;
  gitHistoryFindingsCount?: number;
  /** More history findings existed than were stored. */
  gitHistoryFindingsTruncated?: boolean;
  gitHistoryCommitCount?: number | null;
  /** The history was longer than the commit cap, so only the most recent commits were assessed. */
  gitHistoryTruncated?: boolean;
  gitHistoryScannerVersion?: string;
}

export const NO_GIT_HISTORY_CODE = 'no_git_history_in_upload';
/** Exact wording fixed by D-2026-15 for ZIP uploads. */
export const NO_GIT_HISTORY_ZIP_REASON = 'ZIP uploads do not include git history; connect a GitHub repository (Phase 2) to check it';
const NO_GIT_HISTORY_GITHUB_REASON =
  'No git history was stored for this snapshot (history download was switched off or did not finish). Sync the project again to retry.';

export interface GitHistoryCheckInput {
  /** audit_modules.status of module 06. */
  moduleStatus: string;
  moduleReasonCode: string | null;
  moduleReason: string | null;
  /** audit_modules.result_summary (unknown shape: read defensively). */
  summary: unknown;
  /** Number of audit_findings of module 06 whose rule id starts with GIT_HISTORY_RULE_PREFIX. */
  historyFindingCount: number;
  /** projects.source_type, to pick honest wording when there is no history. */
  sourceType?: string | null;
}

export interface GitHistoryCheckVerdict {
  outcome: CheckOutcome;
  reasonCode: string | null;
  reason: string | null;
}

function readSummary(summary: unknown): { status: GitHistoryStatus | null; assessed: boolean; truncated: boolean } {
  const s = summary !== null && typeof summary === 'object' ? (summary as Record<string, unknown>) : {};
  const status = (GIT_HISTORY_STATUSES as readonly unknown[]).includes(s.gitHistoryStatus) ? (s.gitHistoryStatus as GitHistoryStatus) : null;
  return { status, assessed: s.gitHistoryAssessed === true, truncated: s.gitHistoryTruncated === true };
}

/**
 * Check outcome for 'secrets_in_git_history'.
 * - module did not complete: not_assessed / error / not_applicable carried from the module (never passed);
 * - completed, summary says 'assessed' (and gitHistoryAssessed is true): passed (no history findings) or failed;
 * - completed, summary says 'failed': error (the history scan broke, the file scan may still be fine);
 * - anything else (no summary, no_history, an old run from before Phase 2): not_assessed, no_git_history_in_upload.
 * 'passed' means "no issues found in the assessed history", and says so when the history was truncated.
 */
export function deriveGitHistoryCheck(i: GitHistoryCheckInput): GitHistoryCheckVerdict {
  const noHistoryReason = i.sourceType === 'github' ? NO_GIT_HISTORY_GITHUB_REASON : NO_GIT_HISTORY_ZIP_REASON;
  const notAssessed: GitHistoryCheckVerdict = { outcome: 'not_assessed', reasonCode: NO_GIT_HISTORY_CODE, reason: noHistoryReason };

  if (i.moduleStatus === 'error' || i.moduleStatus === 'not_applicable') {
    return { outcome: i.moduleStatus, reasonCode: i.moduleReasonCode, reason: i.moduleReason };
  }
  if (i.moduleStatus !== 'completed') {
    // cancelled, skipped, pending, running, not_assessed: no verdict was produced.
    return {
      outcome: 'not_assessed',
      reasonCode: i.moduleReasonCode,
      reason: i.moduleReason ?? 'The secrets check did not complete for this audit',
    };
  }

  const s = readSummary(i.summary);
  if (s.status === 'assessed' && s.assessed) {
    const scope = s.truncated ? 'Only the most recent commits were checked (the history is longer than the limit).' : null;
    if (i.historyFindingCount > 0) return { outcome: 'failed', reasonCode: null, reason: scope };
    return {
      outcome: 'passed',
      reasonCode: null,
      reason: scope !== null ? `No issues found in the assessed history. ${scope}` : 'No issues found in the assessed history.',
    };
  }
  if (s.status === 'failed') {
    return {
      outcome: 'error',
      reasonCode: 'scanner_error',
      reason: 'The git history scan could not finish. The check of the current files is not affected.',
    };
  }
  return notAssessed;
}
