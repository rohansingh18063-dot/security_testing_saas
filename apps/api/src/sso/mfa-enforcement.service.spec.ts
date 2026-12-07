import { ConflictException, ForbiddenException } from '@nestjs/common';
import { MfaEnforcementService } from './mfa-enforcement.service';
import { verifyEnrolToken } from './enrol-token';
import { FAKE_KEY_B64, FAKE_KEY, MEMBER, ORG, OWNER, fakeDb, type Route } from '../rbac/test-support';

// Policy decisions with a scripted DB. Written, not run.

const NOW = 1_800_000_000_000;
type Policy = { role: 'owner' | 'member'; sso_enforced: boolean; mfa_required: boolean; grace_ends_at: Date | null; mfa_enabled: boolean };
const policy = (o: Partial<Policy> = {}): Policy => ({ role: 'member', sso_enforced: false, mfa_required: false, grace_ends_at: null, mfa_enabled: false, ...o });

function build(row: Policy | null, extra: Route[] = []) {
  const { db, calls } = fakeDb([[/FROM auth_login_policy/, { rows: row ? [row] : [] }], ...extra]);
  const config = { get: (k: string) => (k === 'MFA_ENCRYPTION_KEY' ? FAKE_KEY_B64 : undefined) };
  const svc = new MfaEnforcementService(db as never, config as never);
  svc.now = () => NOW;
  return { svc, calls };
}

describe('afterPasswordVerified', () => {
  it('SSO-enforced org: no password fallback (403 sso_required)', async () => {
    const { svc } = build(policy({ sso_enforced: true }));
    await expect(svc.afterPasswordVerified(MEMBER, ORG)).rejects.toMatchObject({ response: { code: 'sso_required' } });
  });
  it('SSO enforcement applies to owners too (no owner bypass)', async () => {
    const { svc } = build(policy({ sso_enforced: true, role: 'owner' }));
    await expect(svc.afterPasswordVerified(OWNER, ORG)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('unknown / removed / disabled member: refused', async () => {
    const { svc } = build(null);
    await expect(svc.afterPasswordVerified(MEMBER, ORG)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('MFA required, none enrolled, grace over: enrol_required with a verifiable enrol token for THIS user', async () => {
    const { svc } = build(policy({ mfa_required: true, grace_ends_at: new Date(NOW - 1000) }));
    const r = await svc.afterPasswordVerified(MEMBER, ORG);
    expect(r.action).toBe('enrol_required');
    if (r.action !== 'enrol_required') return;
    expect(verifyEnrolToken(FAKE_KEY, r.enrolToken, NOW)).toMatchObject({ userId: MEMBER, orgId: ORG, via: 'password' });
  });
  it('MFA required, grace running: proceeds and reports when grace ends', async () => {
    const end = new Date(NOW + 86_400_000);
    const { svc } = build(policy({ mfa_required: true, grace_ends_at: end }));
    expect(await svc.afterPasswordVerified(MEMBER, ORG)).toEqual({ action: 'proceed', graceEndsAt: end });
  });
  it('already enrolled: proceeds (the existing MFA challenge step handles them)', async () => {
    const { svc } = build(policy({ mfa_required: true, mfa_enabled: true }));
    expect(await svc.afterPasswordVerified(MEMBER, ORG)).toEqual({ action: 'proceed', graceEndsAt: null });
  });
  it('no policy at all: proceeds', async () => {
    const { svc } = build(policy());
    expect((await svc.afterPasswordVerified(MEMBER, ORG)).action).toBe('proceed');
  });
});

describe('decideForSso', () => {
  it('trusts the IdP factor only when the caller says the org opted in and the claim showed it', async () => {
    const { svc } = build(policy({ mfa_required: true }));
    expect((await svc.decideForSso(MEMBER, ORG, false)).decision).toBe('enrol_required');
    expect((await svc.decideForSso(MEMBER, ORG, true)).decision).toBe('allow');
  });
  it('enrolled member is challenged on SSO too', async () => {
    const { svc } = build(policy({ mfa_enabled: true }));
    expect((await svc.decideForSso(MEMBER, ORG, false)).decision).toBe('challenge');
  });
});

describe('assertSessionAllowed (every guarded request)', () => {
  it('blocks a member whose grace expired, with the stable code', async () => {
    const { svc } = build(policy({ mfa_required: true, grace_ends_at: new Date(NOW - 1) }));
    await expect(svc.assertSessionAllowed({ orgId: ORG, userId: MEMBER })).rejects.toMatchObject({ response: { code: 'mfa_enrolment_required' } });
  });
  it('allows inside grace, when enrolled, and when not required', async () => {
    for (const p of [policy({ mfa_required: true, grace_ends_at: new Date(NOW + 1000) }), policy({ mfa_required: true, mfa_enabled: true }), policy()]) {
      await expect(build(p).svc.assertSessionAllowed({ orgId: ORG, userId: MEMBER })).resolves.toBeUndefined();
    }
  });
  it('refuses a removed or disabled member (no row)', async () => {
    await expect(build(null).svc.assertSessionAllowed({ orgId: ORG, userId: MEMBER })).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('setPolicy', () => {
  const input = { required: true, graceDays: 7 };
  it('refuses to require MFA for the org when the acting admin has none (self lock-out guard)', async () => {
    const { svc, calls } = build(policy({ mfa_enabled: false }));
    await expect(svc.setPolicy({ orgId: ORG, userId: OWNER }, input)).rejects.toBeInstanceOf(ConflictException);
    expect(calls.filter((c) => /INSERT INTO org_mfa_policy/.test(c.sql))).toHaveLength(0);
  });
  it('writes the policy with bound parameters and audits it, in one transaction', async () => {
    const { svc, calls } = build(policy({ mfa_enabled: true }), [
      [/FROM org_mfa_policy WHERE org_id = \$1::uuid FOR UPDATE/, { rows: [{ required: false }] }],
      [/SELECT required, grace_days/, { rows: [{ required: true, grace_days: 7, enforced_since: new Date(NOW), grace_ends_at: new Date(NOW + 7 * 86_400_000) }] }],
    ]);
    const dto = await svc.setPolicy({ orgId: ORG, userId: OWNER }, input, '203.0.113.9');
    const ins = calls.find((c) => /INSERT INTO org_mfa_policy/.test(c.sql))!;
    expect(ins.params).toEqual([ORG, true, 7, OWNER]);
    const audit = calls.find((c) => /INSERT INTO audit_log/.test(c.sql))!;
    expect(audit.params[2]).toBe('mfa_policy.updated');
    expect(dto.required).toBe(true);
    expect(dto.you.status).toBe('satisfied');
  });
  it('turning the rule OFF does not need the admin to have MFA', async () => {
    const { svc } = build(policy({ mfa_enabled: false }), [[/FROM org_mfa_policy WHERE org_id = \$1::uuid FOR UPDATE/, { rows: [{ required: true }] }]]);
    await expect(svc.setPolicy({ orgId: ORG, userId: OWNER }, { required: false, graceDays: 7 })).resolves.toBeDefined();
  });
});
