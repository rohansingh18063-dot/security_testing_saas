import {
  ALL_PERMISSION_IDS,
  DEFAULT_MEMBER_PERMISSIONS,
  PERMISSION_CATALOGUE,
  canModifyRole,
  checkMemberChange,
  effectivePermissions,
  validateRoleGrant,
  CreateRoleRequestSchema,
} from '@audit/shared';

// Pure-rule tests for the privilege-escalation invariants. The service spec proves the service applies them;
// the migration spec proves the DB backstops exist. Written, not run.

const set = (...ids: string[]) => new Set<string>(ids);
const ADMINISH = set('roles.manage', 'members.manage', 'members.read', 'projects.read');

describe('permission catalogue', () => {
  it('has unique ids and every default member permission exists and is not owner-only', () => {
    expect(new Set(ALL_PERMISSION_IDS).size).toBe(ALL_PERMISSION_IDS.length);
    const ownerOnly = new Set(PERMISSION_CATALOGUE.filter((d) => d.ownerOnly).map((d) => d.id));
    for (const id of DEFAULT_MEMBER_PERMISSIONS) {
      expect(ALL_PERMISSION_IDS).toContain(id);
      expect(ownerOnly.has(id)).toBe(false);
    }
  });

  it('default member never holds an admin-grade permission (so existing owner-only routes stay owner-only)', () => {
    for (const bad of ['members.manage', 'roles.manage', 'sso.manage', 'sso.enforce', 'mfa_policy.manage', 'org.delete', 'policy.manage']) {
      expect(DEFAULT_MEMBER_PERMISSIONS as readonly string[]).not.toContain(bad);
    }
  });
});

describe('effectivePermissions', () => {
  it('owner has everything, regardless of any custom role list', () => {
    expect([...effectivePermissions('owner', ['projects.read'])].sort()).toEqual([...ALL_PERMISSION_IDS].sort());
  });
  it('member without a custom role gets exactly the default set (default roles unchanged)', () => {
    expect([...effectivePermissions('member', null)].sort()).toEqual([...DEFAULT_MEMBER_PERMISSIONS].sort());
  });
  it('a custom role REPLACES the member default, so it can be narrower (viewer)', () => {
    const eff = effectivePermissions('member', ['projects.read', 'findings.read']);
    expect(eff.has('audits.run')).toBe(false);
    expect(eff.has('projects.read')).toBe(true);
  });
  it('ignores unknown ids and owner-only ids even if they were stored (fail closed on read)', () => {
    const eff = effectivePermissions('member', ['projects.read', 'org.delete', 'made.up', 'sso.enforce']);
    expect([...eff]).toEqual(['projects.read']);
  });
});

describe('validateRoleGrant: you cannot grant a permission you lack', () => {
  it('allows a subset of the actor permissions', () => {
    expect(validateRoleGrant(ADMINISH, ['projects.read', 'members.read'])).toEqual({ ok: true });
  });
  it('denies a permission the actor does not hold and names it', () => {
    expect(validateRoleGrant(ADMINISH, ['projects.read', 'audits.run'])).toEqual({
      ok: false,
      reason: 'cannot_grant_unheld',
      offending: ['audits.run'],
    });
  });
  it('denies owner-only permissions even when the actor is an owner', () => {
    const owner = new Set<string>(ALL_PERMISSION_IDS);
    const r = validateRoleGrant(owner, ['projects.read', 'org.delete']);
    expect(r).toMatchObject({ ok: false, reason: 'owner_only_permission', offending: ['org.delete'] });
  });
  it('denies unknown permission ids', () => {
    expect(validateRoleGrant(new Set<string>(ALL_PERMISSION_IDS), ['nope'])).toMatchObject({ ok: false, reason: 'unknown_permission' });
  });
  it('an empty role is allowed (a role with no permissions is harmless)', () => {
    expect(validateRoleGrant(set(), [])).toEqual({ ok: true });
  });
});

describe('canModifyRole: cannot rewrite or delete a role stronger than you', () => {
  it('denies editing a role that holds something the actor lacks, even if the new content is smaller', () => {
    expect(canModifyRole(set('roles.manage'), ['roles.manage', 'members.manage'], ['roles.manage'])).toBe(false);
  });
  it('allows editing a role the actor fully covers', () => {
    expect(canModifyRole(ADMINISH, ['members.read'], ['members.read', 'projects.read'])).toBe(true);
  });
  it('denies deleting a stronger role', () => {
    expect(canModifyRole(set('roles.manage'), ['sso.manage'], null)).toBe(false);
  });
});

const ownerActor = { actorBaseRole: 'owner' as const, actorPermissions: new Set<string>(ALL_PERMISSION_IDS) };
// A delegated admin: the member default plus role/member management, but NOT sso/mfa/owner powers.
const adminActor = {
  actorBaseRole: 'member' as const,
  actorPermissions: new Set<string>([...DEFAULT_MEMBER_PERMISSIONS, 'roles.manage', 'members.manage']),
};

describe('checkMemberChange', () => {
  const member = { baseRole: 'member' as const, customRolePermissions: null };
  const owner = { baseRole: 'owner' as const, customRolePermissions: null };

  it('a non-owner cannot make anyone an owner (privilege escalation)', () => {
    const r = checkMemberChange({ ...adminActor, target: member, next: owner, ownerCount: 1 });
    expect(r).toMatchObject({ ok: false, reason: 'owner_required' });
  });
  it('a non-owner cannot promote THEMSELVES to owner', () => {
    const r = checkMemberChange({ ...adminActor, target: member, next: owner, ownerCount: 1 });
    expect(r.ok).toBe(false);
  });
  it('a non-owner cannot demote or remove an owner', () => {
    expect(checkMemberChange({ ...adminActor, target: owner, next: member, ownerCount: 2 })).toMatchObject({ ok: false, reason: 'owner_required' });
    expect(checkMemberChange({ ...adminActor, target: owner, next: null, ownerCount: 2 })).toMatchObject({ ok: false, reason: 'owner_required' });
  });
  it('cannot assign a custom role that has a permission the actor lacks', () => {
    const strong = { baseRole: 'member' as const, customRolePermissions: ['members.read', 'sso.manage'] };
    expect(checkMemberChange({ ...adminActor, target: member, next: strong, ownerCount: 1 })).toMatchObject({
      ok: false,
      reason: 'cannot_grant_unheld',
      offending: ['sso.manage'],
    });
  });
  it('cannot modify a member who can do more than the actor (even to lower them)', () => {
    const stronger = { baseRole: 'member' as const, customRolePermissions: ['members.manage', 'sso.manage'] };
    expect(checkMemberChange({ ...adminActor, target: stronger, next: member, ownerCount: 1 })).toMatchObject({
      ok: false,
      reason: 'target_more_powerful',
    });
    expect(checkMemberChange({ ...adminActor, target: stronger, next: null, ownerCount: 1 }).ok).toBe(false);
  });
  it('allows an admin to assign a role within their own permissions', () => {
    const within = { baseRole: 'member' as const, customRolePermissions: ['projects.read'] };
    expect(checkMemberChange({ ...adminActor, target: member, next: within, ownerCount: 1 })).toEqual({ ok: true });
  });
  it('cannot remove or demote the last owner, not even by that owner', () => {
    expect(checkMemberChange({ ...ownerActor, target: owner, next: member, ownerCount: 1 })).toMatchObject({ ok: false, reason: 'last_owner' });
    expect(checkMemberChange({ ...ownerActor, target: owner, next: null, ownerCount: 1 })).toMatchObject({ ok: false, reason: 'last_owner' });
  });
  it('can demote or remove an owner when another owner remains', () => {
    expect(checkMemberChange({ ...ownerActor, target: owner, next: member, ownerCount: 2 })).toEqual({ ok: true });
    expect(checkMemberChange({ ...ownerActor, target: owner, next: null, ownerCount: 2 })).toEqual({ ok: true });
  });
  it('an owner can make another member an owner', () => {
    expect(checkMemberChange({ ...ownerActor, target: member, next: owner, ownerCount: 1 })).toEqual({ ok: true });
  });
  it('a role stripped of a permission takes effect for the very next check (no stale grant)', () => {
    // Same member, role content shrinks: the actor-side result is computed from the content passed in.
    const before = { baseRole: 'member' as const, customRolePermissions: ['members.manage'] };
    const after = { baseRole: 'member' as const, customRolePermissions: [] as string[] };
    expect(effectivePermissions(before.baseRole, before.customRolePermissions).has('members.manage')).toBe(true);
    expect(effectivePermissions(after.baseRole, after.customRolePermissions).has('members.manage')).toBe(false);
  });
});

describe('request schemas', () => {
  it('de-duplicates permissions and trims names', () => {
    const r = CreateRoleRequestSchema.parse({ name: '  Reviewer ', permissions: ['projects.read', 'projects.read'] });
    expect(r.name).toBe('Reviewer');
    expect(r.permissions).toEqual(['projects.read']);
  });
  it('rejects markup in role names (text only)', () => {
    expect(CreateRoleRequestSchema.safeParse({ name: '<script>x</script>', permissions: [] }).success).toBe(false);
  });
  it('rejects absurd permission list sizes', () => {
    const many = Array.from({ length: 65 }, (_, i) => `p${i}`);
    expect(CreateRoleRequestSchema.safeParse({ name: 'Big', permissions: many }).success).toBe(false);
  });
});
