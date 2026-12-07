import { describe, expect, it } from 'vitest';
import {
  ACTION_TARGET,
  FINDING_ACTIONS,
  FINDING_STATUSES,
  canApplyFindingAction,
  canTransitionFinding,
  type FindingStatus,
} from './finding-lifecycle.js';

// Expected set of reachable targets with BOTH justification and evidence present.
const EXPECTED: Record<FindingStatus, FindingStatus[]> = {
  open: ['acknowledged', 'accepted_risk', 'false_positive', 'verified_resolved'],
  acknowledged: ['accepted_risk', 'false_positive', 'verified_resolved', 'reopened'],
  accepted_risk: ['reopened'],
  false_positive: ['reopened'],
  verified_resolved: ['reopened'],
  reopened: ['acknowledged', 'accepted_risk', 'false_positive', 'verified_resolved'],
};

const full = { hasJustification: true, hasEvidence: true };

describe('canTransitionFinding: every status pair', () => {
  for (const from of FINDING_STATUSES) {
    for (const to of FINDING_STATUSES) {
      const allowed = EXPECTED[from].includes(to);
      it(`${from} -> ${to} is ${allowed ? 'allowed' : 'rejected'} with full context`, () => {
        expect(canTransitionFinding(from, to, full)).toBe(allowed);
      });
    }
  }
});

describe('justification and evidence rules', () => {
  it('accept_risk and false_positive need a justification', () => {
    for (const to of ['accepted_risk', 'false_positive'] as const) {
      expect(canTransitionFinding('open', to, { hasJustification: false, hasEvidence: true })).toBe(false);
      expect(canTransitionFinding('open', to, { hasJustification: true, hasEvidence: false })).toBe(true);
    }
  });

  it('verified_resolved needs evidence, a justification does not substitute', () => {
    expect(canTransitionFinding('open', 'verified_resolved', { hasJustification: true, hasEvidence: false })).toBe(false);
    expect(canTransitionFinding('open', 'verified_resolved', { hasJustification: false, hasEvidence: true })).toBe(true);
  });

  it('acknowledge and reopen need neither', () => {
    const none = { hasJustification: false, hasEvidence: false };
    expect(canTransitionFinding('open', 'acknowledged', none)).toBe(true);
    expect(canTransitionFinding('accepted_risk', 'reopened', none)).toBe(true);
  });

  it('only accepted_risk, false_positive, verified_resolved and acknowledged can be reopened', () => {
    for (const from of ['accepted_risk', 'false_positive', 'verified_resolved', 'acknowledged'] as const) {
      expect(canTransitionFinding(from, 'reopened', { hasJustification: false, hasEvidence: false })).toBe(true);
    }
    expect(canTransitionFinding('open', 'reopened', full)).toBe(false);
    expect(canTransitionFinding('reopened', 'reopened', full)).toBe(false);
  });
});

describe('manual actions', () => {
  it('map to the expected target statuses and none targets verified_resolved', () => {
    expect(Object.keys(ACTION_TARGET).sort()).toEqual([...FINDING_ACTIONS].sort());
    expect(Object.values(ACTION_TARGET)).not.toContain('verified_resolved');
  });

  it('accept_risk / false_positive actions are rejected without a justification', () => {
    expect(canApplyFindingAction('open', 'accept_risk', { hasJustification: false })).toBe(false);
    expect(canApplyFindingAction('open', 'accept_risk', { hasJustification: true })).toBe(true);
    expect(canApplyFindingAction('open', 'false_positive', { hasJustification: false })).toBe(false);
  });

  it('acknowledge works from open and reopened only', () => {
    expect(canApplyFindingAction('open', 'acknowledge', { hasJustification: false })).toBe(true);
    expect(canApplyFindingAction('reopened', 'acknowledge', { hasJustification: false })).toBe(true);
    expect(canApplyFindingAction('verified_resolved', 'acknowledge', { hasJustification: false })).toBe(false);
  });

  it('reopen works from the closed-ish statuses', () => {
    expect(canApplyFindingAction('false_positive', 'reopen', { hasJustification: false })).toBe(true);
    expect(canApplyFindingAction('open', 'reopen', { hasJustification: false })).toBe(false);
  });
});
