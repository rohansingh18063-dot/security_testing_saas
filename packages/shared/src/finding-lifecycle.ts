// Finding lifecycle (contract 3). The DB guard trigger in migration 0010 enforces the same table;
// keep both in sync. "Manual" actions are the four in FINDING_ACTIONS; verified_resolved is only ever
// set by the system (re-scan by the same scanner/module that completed) and always carries evidence.

export const FINDING_STATUSES = [
  'open',
  'acknowledged',
  'accepted_risk',
  'false_positive',
  'verified_resolved',
  'reopened',
] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const FINDING_ACTIONS = ['acknowledge', 'accept_risk', 'false_positive', 'reopen'] as const;
export type FindingAction = (typeof FINDING_ACTIONS)[number];

/** Statuses that count as "still a problem" for counts and for verification-by-absence. */
export const ACTIVE_FINDING_STATUSES: readonly FindingStatus[] = ['open', 'acknowledged', 'reopened'];

export const ACTION_TARGET: Record<FindingAction, FindingStatus> = {
  acknowledge: 'acknowledged',
  accept_risk: 'accepted_risk',
  false_positive: 'false_positive',
  reopen: 'reopened',
};

export interface TransitionContext {
  hasJustification: boolean;
  hasEvidence: boolean;
}

/** Allowed target statuses per source status (before the justification / evidence rules). */
const ALLOWED: Record<FindingStatus, readonly FindingStatus[]> = {
  open: ['acknowledged', 'accepted_risk', 'false_positive', 'verified_resolved'],
  acknowledged: ['accepted_risk', 'false_positive', 'verified_resolved', 'reopened'],
  accepted_risk: ['reopened'],
  false_positive: ['reopened'],
  verified_resolved: ['reopened'],
  reopened: ['acknowledged', 'accepted_risk', 'false_positive', 'verified_resolved'],
};

export function canTransitionFinding(from: FindingStatus, to: FindingStatus, ctx: TransitionContext): boolean {
  if (!ALLOWED[from]?.includes(to)) return false;
  if ((to === 'accepted_risk' || to === 'false_positive') && !ctx.hasJustification) return false;
  if (to === 'verified_resolved' && !ctx.hasEvidence) return false;
  return true;
}

/**
 * Manual action check used by the API. Actions never produce verified_resolved, and evidence is not
 * a user-supplied input, so hasEvidence is forced to false here.
 */
export function canApplyFindingAction(
  from: FindingStatus,
  action: FindingAction,
  ctx: { hasJustification: boolean },
): boolean {
  return canTransitionFinding(from, ACTION_TARGET[action], { hasJustification: ctx.hasJustification, hasEvidence: false });
}

export function isFindingAction(v: string): v is FindingAction {
  return (FINDING_ACTIONS as readonly string[]).includes(v);
}
