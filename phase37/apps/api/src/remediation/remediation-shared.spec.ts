// Tests of the pure contract in packages/shared/src/remediation.ts. Lives here because 4b owns only this folder;
// the integrator may move it next to the shared package tests.
import {
  APPROVER_ROLES,
  ApprovePatchRequestSchema,
  PATCH_STATES,
  PATCH_TRANSITIONS,
  ProposeTemplatePatchRequestSchema,
  VerificationResultRequestSchema,
  canTransition,
  decideVerificationOutcome,
  isApproverRole,
  type VerificationFacts,
} from '@audit/shared';

const ok: VerificationFacts = { rescanCompleted: true, findingPresent: false, newFindingsCount: 0, testsStatus: 'passed', baselineTestsPassed: true };

describe('state machine', () => {
  it('matches the documented flow proposed -> approved -> applied -> verified | failed | rolled_back', () => {
    expect(canTransition('proposed', 'approved')).toBe(true);
    expect(canTransition('approved', 'applied')).toBe(true);
    expect(canTransition('applied', 'verified')).toBe(true);
    expect(canTransition('applied', 'failed')).toBe(true);
    expect(canTransition('applied', 'rolled_back')).toBe(true);
  });
  it('cannot skip approval or leave a terminal state', () => {
    expect(canTransition('proposed', 'applied')).toBe(false);
    expect(canTransition('proposed', 'verified')).toBe(false);
    expect(canTransition('approved', 'verified')).toBe(false);
    expect(PATCH_TRANSITIONS.rolled_back).toEqual([]);
    for (const s of PATCH_STATES) expect(canTransition(s, s)).toBe(false);
  });
});

describe('decideVerificationOutcome', () => {
  it.each([
    ['fix works', ok, 'verified'],
    ['finding remains', { ...ok, findingPresent: true }, 'finding_remains'],
    ['new finding', { ...ok, newFindingsCount: 3 }, 'new_findings'],
    ['tests now fail', { ...ok, testsStatus: 'failed' as const }, 'regressed'],
    ['tests were already failing', { ...ok, testsStatus: 'failed' as const, baselineTestsPassed: false }, 'fix_applied'],
    ['tests not run', { ...ok, testsStatus: 'not_run' as const }, 'fix_applied'],
    ['tests unavailable', { ...ok, testsStatus: 'unavailable' as const }, 'fix_applied'],
    ['no re-scan', { ...ok, rescanCompleted: false }, 'error'],
  ])('%s => %s', (_n, facts, expected) => {
    expect(decideVerificationOutcome(facts as VerificationFacts)).toBe(expected);
  });
  it('finding_remains beats passing tests: tests never rescue a still-present finding', () => {
    expect(decideVerificationOutcome({ ...ok, findingPresent: true, testsStatus: 'passed' })).toBe('finding_remains');
  });
});

describe('roles and request schemas', () => {
  it('only owner and admin approve', () => {
    expect([...APPROVER_ROLES]).toEqual(['owner', 'admin']);
    expect(isApproverRole('member')).toBe(false);
    expect(isApproverRole('viewer')).toBe(false);
  });
  it('approval needs a reason of 10+ characters and the reviewed diff hash', () => {
    const good = { reason: 'checked every line', diffSha256: 'a'.repeat(64) };
    expect(ApprovePatchRequestSchema.safeParse(good).success).toBe(true);
    expect(ApprovePatchRequestSchema.safeParse({ ...good, reason: 'ok' }).success).toBe(false);
    expect(ApprovePatchRequestSchema.safeParse({ ...good, diffSha256: 'zz' }).success).toBe(false);
    expect(ApprovePatchRequestSchema.safeParse({ ...good, extra: 1 }).success).toBe(false); // strict
  });
  it('propose-template rejects unknown fields and bad template ids', () => {
    const f = '11111111-1111-4111-8111-111111111111';
    expect(ProposeTemplatePatchRequestSchema.safeParse({ findingId: f, templateId: 'secret-to-env-js' }).success).toBe(true);
    expect(ProposeTemplatePatchRequestSchema.safeParse({ findingId: f, templateId: '../x' }).success).toBe(false);
    expect(ProposeTemplatePatchRequestSchema.safeParse({ findingId: f, templateId: 'a', severity: 'info' }).success).toBe(false);
  });
  it('the worker result schema is strict (no smuggled "outcome")', () => {
    const r = { patchId: '11111111-1111-4111-8111-111111111111', rescanRunId: null, rescanCompleted: false, findingPresent: false, newFindingsCount: 0, testsStatus: 'not_run', testsTotal: null, testsFailed: null, baselineTestsPassed: null, modeBUsed: false, sandboxRunId: null };
    expect(VerificationResultRequestSchema.safeParse(r).success).toBe(true);
    expect(VerificationResultRequestSchema.safeParse({ ...r, outcome: 'verified' }).success).toBe(false);
  });
});
