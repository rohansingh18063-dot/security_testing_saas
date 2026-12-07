import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ALL_PERMISSION_IDS, DEFAULT_MEMBER_PERMISSIONS } from '@audit/shared';
import { RbacService } from './rbac.service';
import { ADMIN, MEMBER, ORG, OWNER, OWNER2, ROLE_ADMIN, ROLE_VIEWER, fakeDb, pgError, type Route } from './test-support';

// Service-level invariants, with a scripted fake database (no real DB, no network). Written, not run.

type M = { id: string; user_id: string; role: 'owner' | 'member'; custom_role_id: string | null; custom_permissions: string[] | null };
const m = (user: string, role: 'owner' | 'member', perms: string[] | null = null, roleId: string | null = null): M => ({
  id: `m-${user}`,
  user_id: user,
  role,
  custom_role_id: roleId,
  custom_permissions: perms,
});

const now = new Date('2026-01-01T00:00:00Z');
const roleRow = (id: string, name: string, permissions: string[]) => ({ id, name, description: '', permissions, created_at: now, updated_at: now });

/** Routes for a world: memberships by user id, owner list, roles by id. */
function world(o: { members: M[]; roles?: ReturnType<typeof roleRow>[]; extra?: Route[] }) {
  const byUser = new Map(o.members.map((x) => [x.user_id, x]));
  const roles = new Map((o.roles ?? []).map((r) => [r.id, r]));
  const routes: Route[] = [
    [/FROM org_members m\s+LEFT JOIN org_roles r/, (p) => ({ rows: [byUser.get(p[1] as string)].filter(Boolean) })],
    [/FROM org_members WHERE org_id = \$1::uuid AND role = 'owner'/, () => ({ rows: o.members.filter((x) => x.role === 'owner').map((x) => ({ user_id: x.user_id })) })],
    [/FROM org_roles WHERE org_id = \$1::uuid AND id = \$2::uuid FOR UPDATE/, (p) => ({ rows: [roles.get(p[1] as string)].filter(Boolean) })],
    ...(o.extra ?? []),
  ];
  return fakeDb(routes);
}

const sqlOf = (calls: { sql: string; params: unknown[] }[], re: RegExp) => calls.filter((c) => re.test(c.sql));

describe('RbacService.permissionsFor', () => {
  it('returns null (no access) when the caller has no membership row', async () => {
    const { db } = world({ members: [] });
    const svc = new RbacService(db as never);
    expect(await svc.permissionsFor({ orgId: ORG, userId: MEMBER })).toBeNull();
    expect(await svc.me({ orgId: ORG, userId: MEMBER })).toEqual({ baseRole: 'member', permissions: [] });
  });
  it('owner gets every permission; default member gets the default set; custom role replaces it', async () => {
    const { db } = world({ members: [m(OWNER, 'owner'), m(MEMBER, 'member'), m(ADMIN, 'member', ['projects.read'], ROLE_VIEWER)] });
    const svc = new RbacService(db as never);
    expect((await svc.me({ orgId: ORG, userId: OWNER })).permissions).toHaveLength(ALL_PERMISSION_IDS.length);
    expect((await svc.me({ orgId: ORG, userId: MEMBER })).permissions.sort()).toEqual([...DEFAULT_MEMBER_PERMISSIONS].sort());
    expect((await svc.me({ orgId: ORG, userId: ADMIN })).permissions).toEqual(['projects.read']);
  });
  it('runs inside withTenant with the caller identity (RLS context)', async () => {
    const { db } = world({ members: [m(OWNER, 'owner')] });
    await new RbacService(db as never).permissionsFor({ orgId: ORG, userId: OWNER });
    expect(db.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: OWNER }, expect.any(Function));
  });
});

describe('RbacService.createRole', () => {
  const insertRoute = (): Route => [/INSERT INTO org_roles/, (p) => ({ rows: [roleRow('r-new', p[1] as string, p[3] as string[])] })];

  it('refuses permissions the actor lacks: 403, nothing inserted, nothing audited', async () => {
    const { db, calls } = world({ members: [m(ADMIN, 'member', ['roles.manage', 'members.read'], ROLE_ADMIN)], extra: [insertRoute()] });
    const svc = new RbacService(db as never);
    await expect(
      svc.createRole({ orgId: ORG, userId: ADMIN }, { name: 'Sneaky', description: '', permissions: ['members.read', 'sso.manage'] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sqlOf(calls, /INSERT INTO org_roles/)).toHaveLength(0);
    expect(sqlOf(calls, /INSERT INTO audit_log/)).toHaveLength(0);
  });

  it('refuses owner-only permissions even for an owner', async () => {
    const { db, calls } = world({ members: [m(OWNER, 'owner')], extra: [insertRoute()] });
    await expect(
      new RbacService(db as never).createRole({ orgId: ORG, userId: OWNER }, { name: 'Boss', description: '', permissions: ['org.delete'] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sqlOf(calls, /INSERT INTO org_roles/)).toHaveLength(0);
  });

  it('a removed actor (no membership) cannot create roles', async () => {
    const { db } = world({ members: [], extra: [insertRoute()] });
    await expect(
      new RbacService(db as never).createRole({ orgId: ORG, userId: ADMIN }, { name: 'Ghost', description: '', permissions: [] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('creates the role with BOUND parameters and writes the audit row on the same client', async () => {
    const { db, client, calls } = world({ members: [m(OWNER, 'owner')], extra: [insertRoute()] });
    const out = await new RbacService(db as never).createRole(
      { orgId: ORG, userId: OWNER },
      { name: 'Reviewer', description: 'reads', permissions: ['projects.read'] },
      '203.0.113.9',
    );
    expect(out.name).toBe('Reviewer');
    const insert = sqlOf(calls, /INSERT INTO org_roles/)[0]!;
    expect(insert.params).toEqual([ORG, 'Reviewer', 'reads', ['projects.read'], OWNER]);
    expect(insert.sql).not.toContain('Reviewer'); // value is a parameter, never concatenated
    const audit = sqlOf(calls, /INSERT INTO audit_log/)[0]!;
    expect(audit.params[2]).toBe('rbac.role_created');
    expect(db.withTenant).toHaveBeenCalledTimes(1); // one transaction: change + audit commit together
    expect(client.query).toHaveBeenCalled();
  });

  it('maps a duplicate name (23505) to 409 role_name_taken', async () => {
    const { db } = world({ members: [m(OWNER, 'owner')], extra: [[/INSERT INTO org_roles/, () => pgError('dup', '23505')]] });
    await expect(
      new RbacService(db as never).createRole({ orgId: ORG, userId: OWNER }, { name: 'Dup', description: '', permissions: [] }),
    ).rejects.toMatchObject({ response: { code: 'role_name_taken' } });
  });
});

describe('RbacService.updateRole / deleteRole', () => {
  it('cannot edit a role stronger than the actor, even to shrink it', async () => {
    const strong = roleRow(ROLE_ADMIN, 'Admin', ['roles.manage', 'sso.manage']);
    const { db, calls } = world({ members: [m(ADMIN, 'member', ['roles.manage'], ROLE_VIEWER)], roles: [strong] });
    await expect(
      new RbacService(db as never).updateRole({ orgId: ORG, userId: ADMIN }, ROLE_ADMIN, { name: 'Admin', description: '', permissions: ['roles.manage'] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sqlOf(calls, /UPDATE org_roles/)).toHaveLength(0);
  });

  it('cannot delete a stronger role', async () => {
    const strong = roleRow(ROLE_ADMIN, 'Admin', ['roles.manage', 'sso.manage']);
    const { db, calls } = world({ members: [m(ADMIN, 'member', ['roles.manage'], ROLE_VIEWER)], roles: [strong] });
    await expect(new RbacService(db as never).deleteRole({ orgId: ORG, userId: ADMIN }, ROLE_ADMIN)).rejects.toBeInstanceOf(ForbiddenException);
    expect(sqlOf(calls, /DELETE FROM org_roles/)).toHaveLength(0);
  });

  it('answers 404 for a role of another organisation (RLS returns no row)', async () => {
    const { db } = world({ members: [m(OWNER, 'owner')] });
    await expect(new RbacService(db as never).deleteRole({ orgId: ORG, userId: OWNER }, ROLE_ADMIN)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses to delete a role that members still use (409 role_in_use)', async () => {
    const r = roleRow(ROLE_VIEWER, 'Viewer', ['projects.read']);
    const { db, calls } = world({ members: [m(OWNER, 'owner')], roles: [r], extra: [[/DELETE FROM org_roles/, () => pgError('fk', '23503')]] });
    await expect(new RbacService(db as never).deleteRole({ orgId: ORG, userId: OWNER }, ROLE_VIEWER)).rejects.toMatchObject({
      response: { code: 'role_in_use' },
    });
    expect(sqlOf(calls, /INSERT INTO audit_log/)).toHaveLength(0);
  });

  it('audits an update with added and removed permission ids', async () => {
    const r = roleRow(ROLE_VIEWER, 'Viewer', ['projects.read', 'findings.read']);
    const { db, calls } = world({
      members: [m(OWNER, 'owner')],
      roles: [r],
      extra: [[/UPDATE org_roles/, (p) => ({ rows: [roleRow(ROLE_VIEWER, p[2] as string, p[4] as string[])] })]],
    });
    await new RbacService(db as never).updateRole({ orgId: ORG, userId: OWNER }, ROLE_VIEWER, {
      name: 'Viewer',
      description: '',
      permissions: ['projects.read', 'reports.read'],
    });
    const meta = JSON.parse(sqlOf(calls, /INSERT INTO audit_log/)[0]!.params[6] as string) as { added: string[]; removed: string[] };
    expect(meta.added).toEqual(['reports.read']);
    expect(meta.removed).toEqual(['findings.read']);
  });
});

describe('RbacService.assignMemberRole: escalation and last owner', () => {
  const admin = m(ADMIN, 'member', ['members.manage', 'members.read', 'projects.read'], ROLE_ADMIN);
  const adminRole = roleRow(ROLE_ADMIN, 'Admin', ['members.manage', 'members.read', 'projects.read']);

  it('a delegated admin cannot make a member an owner', async () => {
    const { db, calls } = world({ members: [m(OWNER, 'owner'), admin, m(MEMBER, 'member', ['projects.read'], ROLE_VIEWER)], roles: [adminRole] });
    await expect(
      new RbacService(db as never).assignMemberRole({ orgId: ORG, userId: ADMIN }, MEMBER, { baseRole: 'owner', customRoleId: null }),
    ).rejects.toMatchObject({ response: { code: 'owner_required' } });
    expect(sqlOf(calls, /UPDATE org_members/)).toHaveLength(0);
  });

  it('a delegated admin cannot promote THEMSELVES to owner', async () => {
    const { db, calls } = world({ members: [m(OWNER, 'owner'), admin], roles: [adminRole] });
    await expect(
      new RbacService(db as never).assignMemberRole({ orgId: ORG, userId: ADMIN }, ADMIN, { baseRole: 'owner', customRoleId: null }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sqlOf(calls, /UPDATE org_members/)).toHaveLength(0);
  });

  it('cannot hand a member a role holding a permission the admin lacks', async () => {
    const big = roleRow(ROLE_VIEWER, 'Big', ['members.read', 'sso.manage']);
    // The target currently holds only a read role (within the admin's reach), so the DENIAL comes from the new role.
    const { db, calls } = world({ members: [m(OWNER, 'owner'), admin, m(MEMBER, 'member', ['projects.read'], null)], roles: [adminRole, big] });
    await expect(
      new RbacService(db as never).assignMemberRole({ orgId: ORG, userId: ADMIN }, MEMBER, { baseRole: 'member', customRoleId: ROLE_VIEWER }),
    ).rejects.toMatchObject({ response: { code: 'cannot_grant_unheld' } });
    expect(sqlOf(calls, /UPDATE org_members/)).toHaveLength(0);
  });

  it('the only owner cannot be demoted: 409 last_owner', async () => {
    const { db, calls } = world({ members: [m(OWNER, 'owner'), m(MEMBER, 'member')] });
    await expect(
      new RbacService(db as never).assignMemberRole({ orgId: ORG, userId: OWNER }, OWNER, { baseRole: 'member', customRoleId: null }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(sqlOf(calls, /UPDATE org_members/)).toHaveLength(0);
  });

  it('locks the owner rows before counting (serialises concurrent demotions)', async () => {
    const { db, calls } = world({ members: [m(OWNER, 'owner'), m(OWNER2, 'owner')] });
    await new RbacService(db as never).assignMemberRole({ orgId: ORG, userId: OWNER }, OWNER2, { baseRole: 'member', customRoleId: null });
    const lock = calls.findIndex((c) => /role = 'owner' ORDER BY id FOR UPDATE/.test(c.sql));
    const update = calls.findIndex((c) => /UPDATE org_members/.test(c.sql));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(update);
  });

  it('with two owners one may demote the other, and the change is audited with from/to', async () => {
    const { db, calls } = world({ members: [m(OWNER, 'owner'), m(OWNER2, 'owner')] });
    await new RbacService(db as never).assignMemberRole({ orgId: ORG, userId: OWNER }, OWNER2, { baseRole: 'member', customRoleId: null }, '203.0.113.9');
    const upd = sqlOf(calls, /UPDATE org_members/)[0]!;
    expect(upd.params).toEqual([ORG, OWNER2, 'member', null]);
    const audit = sqlOf(calls, /INSERT INTO audit_log/)[0]!;
    expect(audit.params[2]).toBe('rbac.member_role_changed');
    expect(JSON.parse(audit.params[6] as string)).toMatchObject({ from: { baseRole: 'owner' }, to: { baseRole: 'member' } });
  });

  it('a custom role is dropped when the target becomes owner (owner never carries one)', async () => {
    const { db, calls } = world({ members: [m(OWNER, 'owner'), m(MEMBER, 'member', ['projects.read'], ROLE_VIEWER)], roles: [roleRow(ROLE_VIEWER, 'V', ['projects.read'])] });
    await new RbacService(db as never).assignMemberRole({ orgId: ORG, userId: OWNER }, MEMBER, { baseRole: 'owner', customRoleId: ROLE_VIEWER });
    expect(sqlOf(calls, /UPDATE org_members/)[0]!.params).toEqual([ORG, MEMBER, 'owner', null]);
  });

  it('404 for a person who is not a member of this organisation', async () => {
    const { db } = world({ members: [m(OWNER, 'owner')] });
    await expect(
      new RbacService(db as never).assignMemberRole({ orgId: ORG, userId: OWNER }, MEMBER, { baseRole: 'member', customRoleId: null }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('RbacService.removeMember', () => {
  it('refuses to remove the last owner and does not touch any row', async () => {
    const { db, calls } = world({ members: [m(OWNER, 'owner')] });
    await expect(new RbacService(db as never).removeMember({ orgId: ORG, userId: OWNER }, OWNER)).rejects.toMatchObject({ response: { code: 'last_owner' } });
    expect(sqlOf(calls, /DELETE FROM org_members/)).toHaveLength(0);
  });
  it('a delegated admin cannot remove an owner', async () => {
    const { db, calls } = world({ members: [m(OWNER, 'owner'), m(OWNER2, 'owner'), m(ADMIN, 'member', ['members.manage', 'members.read'], ROLE_ADMIN)], roles: [roleRow(ROLE_ADMIN, 'A', ['members.manage', 'members.read'])] });
    await expect(new RbacService(db as never).removeMember({ orgId: ORG, userId: ADMIN }, OWNER2)).rejects.toBeInstanceOf(ForbiddenException);
    expect(sqlOf(calls, /DELETE FROM org_members/)).toHaveLength(0);
  });
  it('removes the member, drops the SSO link and audits, all in one transaction', async () => {
    const { db, calls } = world({ members: [m(OWNER, 'owner'), m(MEMBER, 'member')] });
    await new RbacService(db as never).removeMember({ orgId: ORG, userId: OWNER }, MEMBER);
    expect(sqlOf(calls, /DELETE FROM org_sso_identities/)).toHaveLength(1);
    expect(sqlOf(calls, /DELETE FROM org_members/)[0]!.params).toEqual([ORG, MEMBER]);
    expect(sqlOf(calls, /INSERT INTO audit_log/)[0]!.params[2]).toBe('rbac.member_removed');
    expect(db.withTenant).toHaveBeenCalledTimes(1);
  });
});
