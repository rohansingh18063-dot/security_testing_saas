// Written, NOT run (build-only phase). Gate G4 enforcement: the decision table must fail closed.
import { describe, expect, it } from 'vitest';
import { SandboxGateService } from './sandbox-gate.service';

const REF = 'G4-FAKE-REPORT-001';
const open = { flagEnabled: true, g4Ref: REF, orgOptedIn: true, ackedRefs: [REF] };

describe('SandboxGateService.decide', () => {
  it('allows only when flag, G4 reference, opt-in and acknowledgement of the CURRENT reference all hold', () => {
    expect(SandboxGateService.decide(open).allowed).toBe(true);
  });

  it.each([
    ['flag off', { ...open, flagEnabled: false }],
    ['no G4 report recorded', { ...open, g4Ref: null }],
    ['org not opted in', { ...open, orgOptedIn: false }],
    ['no acknowledgement', { ...open, ackedRefs: [] }],
    ['acknowledgement of an OLD report', { ...open, ackedRefs: ['G4-OLD'] }],
  ])('refuses: %s', (_n, input) => {
    const s = SandboxGateService.decide(input);
    expect(s.allowed).toBe(false);
    expect(s.reason.length).toBeGreaterThan(0);
  });

  it('always carries the not-approved notice', () => {
    expect(SandboxGateService.decide(open).notice).toMatch(/NOT approved/);
  });

  it('flag default: unset or the string "false" is closed', () => {
    for (const v of [undefined, false, 'false', '']) {
      const svc = new SandboxGateService({ get: () => v } as never, {} as never);
      expect(svc.flagEnabled()).toBe(false);
    }
    expect(new SandboxGateService({ get: () => 'true' } as never, {} as never).flagEnabled()).toBe(true);
  });

  it('isAllowed fails closed when the DB throws', async () => {
    const db = { withTenant: () => Promise.reject(new Error('db down')) };
    const svc = new SandboxGateService({ get: () => 'true' } as never, db as never);
    await expect(svc.isAllowed('00000000-0000-0000-0000-000000000001')).resolves.toBe(false);
  });
});
