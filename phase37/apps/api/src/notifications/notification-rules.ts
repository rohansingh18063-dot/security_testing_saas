import type { NotificationEventKind, SeverityCounts } from '@audit/shared';

/**
 * Pure decision: which events does a finished audit produce?
 *
 * - audit.finished: every audit that reached a result a person cares about (completed, completed_partial, failed).
 *   A cancelled audit is the user's own action and produces nothing.
 * - regression.detected and finding.critical_new need a BASELINE (a previous completed audit of the same project).
 *   Without one there is nothing to compare, so neither fires: the first audit is "everything is new", which is not
 *   a regression and would only be noise. The audit.finished payload then carries newFindings = null (unknown),
 *   never zero.
 * - "New" excludes findings whose module was not completed in the baseline (newly assessed is not newly introduced).
 * The deterministic engine owns severity and status; nothing here reads or produces AI text.
 */
export interface ChangeSummary {
  /** null = no baseline audit exists. */
  baselineAuditId: string | null;
  newCounts: SeverityCounts | null;
  criticalNew: { findingId: string; ruleId: string }[];
  regressedCount: number;
}

export const NOTIFY_FINAL_STATUSES = new Set(['completed', 'completed_partial', 'failed']);

export function decideEvents(finalStatus: string, change: ChangeSummary): NotificationEventKind[] {
  if (!NOTIFY_FINAL_STATUSES.has(finalStatus)) return [];
  const out: NotificationEventKind[] = ['audit.finished'];
  // A failed audit has no trustworthy findings: never raise finding alerts from it.
  if (finalStatus === 'failed' || change.baselineAuditId === null) return out;
  if (change.regressedCount > 0) out.push('regression.detected');
  if (change.criticalNew.length > 0) out.push('finding.critical_new');
  return out;
}
