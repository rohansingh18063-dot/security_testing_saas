import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  ALL_PERMISSION_IDS,
  PERMISSION_CATALOGUE,
  DEFAULT_MEMBER_PERMISSIONS,
  canModifyRole,
  checkMemberChange,
  effectivePermissions,
  isPermissionId,
  validateRoleGrant,
} from '@audit/shared';
import type {
  AssignMemberRoleRequest,
  BaseRole,
  CreateRoleRequest,
  MemberChangeDenial,
  MyPermissionsResponse,
  OrgRoleDto,
  OrgRoleListResponse,
  PermissionCatalogueResponse,
  PermissionId,
  RbacErrorCode,
  RbacMemberListResponse,
  UpdateRoleRequest,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { writeAudit } from './audit-writer';

type Actor = Pick<AuthUser, 'orgId' | 'userId'>;

type MembershipRow = {
  id: string;
  user_id: string;
  role: BaseRole;
  custom_role_id: string | null;
  custom_permissions: string[] | null;
};

type RoleRow = {
  id: string;
  name: string;
  description: string;
  permissions: string[];
  created_at: Date;
  updated_at: Date;
  member_count?: string | number;
};

function deny(status: 403 | 404 | 409, code: RbacErrorCode, message: string): never {
  const body = { message, code };
  if (status === 403) throw new ForbiddenException(body);
  if (status === 404) throw new NotFoundException(body);
  throw new ConflictException(body);
}

/** Plain-language text per refusal, shown to the person who hit it. Never lists someone else's permissions. */
const DENIAL_TEXT: Record<Exclude<MemberChangeDenial, { ok: true }>['reason'], string> = {
  owner_required: 'Only an owner can add or remove owners.',
  target_more_powerful: 'You cannot change a person who can do more than you can.',
  cannot_grant_unheld: 'You cannot give someone a permission you do not have yourself.',
  last_owner: 'An organisation must keep at least one owner.',
};

/**
 * Custom roles and member role changes. SECURITY MODEL
 *  - Authorisation is computed INSIDE the transaction that makes the change, from the live membership row
 *    (never from the session snapshot), after locking the rows involved. A role changed a millisecond ago
 *    is honoured; two concurrent changes cannot both pass a stale check.
 *  - The pure rules live in @audit/shared/rbac (tested without a database). The DB adds two backstops
 *    (migration 0031): last-owner trigger and owner-grant trigger.
 *  - Every change writes an audit_log row in the same transaction.
 */
@Injectable()
export class RbacService {
  constructor(private readonly db: DbService) {}

  // ------------------------------------------------------------------ resolving permissions

  /**
   * Live effective permissions of the caller. No membership row => empty set (fail closed).
   * Owner short-circuits to "all" but still requires the membership row to exist.
   */
  async permissionsFor(user: Actor): Promise<{ baseRole: BaseRole; permissions: ReadonlySet<PermissionId> } | null> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (client) =>
      this.loadEffective(client, user.orgId, user.userId),
    );
  }

  async me(user: Actor): Promise<MyPermissionsResponse> {
    const eff = await this.permissionsFor(user);
    if (!eff) return { baseRole: 'member', permissions: [] };
    return { baseRole: eff.baseRole, permissions: ALL_PERMISSION_IDS.filter((id) => eff.permissions.has(id)) };
  }

  private async loadEffective(client: PoolClient, orgId: string, userId: string) {
    const row = await this.loadMember(client, orgId, userId, false);
    if (!row) return null;
    return { baseRole: row.role, permissions: effectivePermissions(row.role, row.custom_permissions) };
  }

  private async loadMember(
    client: PoolClient,
    orgId: string,
    userId: string,
    lock: boolean,
  ): Promise<MembershipRow | undefined> {
    // FOR UPDATE OF m locks only the membership row, not the role row. Bound parameters only.
    const res = await client.query<MembershipRow>(
      `SELECT m.id, m.user_id, m.role, m.custom_role_id, r.permissions AS custom_permissions
         FROM org_members m
         LEFT JOIN org_roles r ON r.id = m.custom_role_id AND r.org_id = m.org_id
        WHERE m.org_id = $1::uuid AND m.user_id = $2::uuid
        ${lock ? 'FOR UPDATE OF m' : ''}`,
      [orgId, userId],
    );
    return res.rows[0];
  }

  // ------------------------------------------------------------------ catalogue and reads

  catalogue(): PermissionCatalogueResponse {
    return {
      permissions: PERMISSION_CATALOGUE.map((d) => ({ ...d })),
      defaultMemberPermissions: [...DEFAULT_MEMBER_PERMISSIONS],
    };
  }

  async listRoles(user: Actor): Promise<OrgRoleListResponse> {
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<RoleRow>(
        `SELECT r.id, r.name, r.description, r.permissions, r.created_at, r.updated_at,
                (SELECT count(*) FROM org_members m WHERE m.org_id = r.org_id AND m.custom_role_id = r.id) AS member_count
           FROM org_roles r
          WHERE r.org_id = $1::uuid
          ORDER BY lower(r.name)`,
        [user.orgId],
      );
      return res.rows;
    });
    return { roles: rows.map(toRoleDto) };
  }

  async listMembers(user: Actor): Promise<RbacMemberListResponse> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      // org_member_directory (0005) is the only sanctioned path to member emails (users is global).
      const res = await client.query<{
        user_id: string;
        email: string;
        role: BaseRole;
        custom_role_id: string | null;
        custom_role_name: string | null;
      }>(
        `SELECT d.user_id, d.email, d.role, m.custom_role_id, r.name AS custom_role_name
           FROM org_member_directory($1::uuid) d
           JOIN org_members m ON m.org_id = $1::uuid AND m.user_id = d.user_id
           LEFT JOIN org_roles r ON r.id = m.custom_role_id AND r.org_id = m.org_id
          ORDER BY (d.role = 'owner') DESC, lower(d.email)`,
        [user.orgId],
      );
      return {
        members: res.rows.map((r) => ({
          userId: r.user_id,
          email: r.email,
          baseRole: r.role,
          customRoleId: r.custom_role_id,
          customRoleName: r.custom_role_name,
        })),
      };
    });
  }

  // ------------------------------------------------------------------ role CRUD

  async createRole(user: Actor, input: CreateRoleRequest, ip?: string): Promise<OrgRoleDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const actor = await this.requireActor(client, user);
      this.assertGrantable(actor.permissions, input.permissions);
      try {
        const res = await client.query<RoleRow>(
          `INSERT INTO org_roles (org_id, name, description, permissions, created_by)
           VALUES ($1::uuid, $2::text, $3::text, $4::text[], $5::uuid)
           RETURNING id, name, description, permissions, created_at, updated_at`,
          [user.orgId, input.name, input.description, input.permissions, user.userId],
        );
        const row = res.rows[0]!;
        await writeAudit(client, {
          orgId: user.orgId,
          actorUserId: user.userId,
          action: 'rbac.role_created',
          resourceType: 'org_role',
          resourceId: row.id,
          ip,
          metadata: { name: row.name, permissions: row.permissions },
        });
        return toRoleDto({ ...row, member_count: 0 });
      } catch (err) {
        if ((err as { code?: string }).code === '23505') deny(409, 'role_name_taken', 'A role with this name already exists.');
        throw err;
      }
    });
  }

  async updateRole(user: Actor, roleId: string, input: UpdateRoleRequest, ip?: string): Promise<OrgRoleDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const actor = await this.requireActor(client, user);
      const existing = await this.lockRole(client, user.orgId, roleId);

      // The new content must be valid and held by the actor ...
      this.assertGrantable(actor.permissions, input.permissions);
      // ... and the actor must also hold everything the role has TODAY, so they cannot rewrite a role
      // that is stronger than themselves (e.g. strip an admin role's powers or swap them out).
      if (!canModifyRole(actor.permissions, existing.permissions, input.permissions)) {
        deny(403, 'target_more_powerful', 'You cannot change a role that can do more than you can.');
      }
      try {
        const res = await client.query<RoleRow>(
          `UPDATE org_roles SET name = $3::text, description = $4::text, permissions = $5::text[]
            WHERE org_id = $1::uuid AND id = $2::uuid
        RETURNING id, name, description, permissions, created_at, updated_at,
                  (SELECT count(*) FROM org_members m WHERE m.org_id = org_roles.org_id AND m.custom_role_id = org_roles.id) AS member_count`,
          [user.orgId, roleId, input.name, input.description, input.permissions],
        );
        const row = res.rows[0]!;
        const before = new Set(existing.permissions);
        const after = new Set(row.permissions);
        await writeAudit(client, {
          orgId: user.orgId,
          actorUserId: user.userId,
          action: 'rbac.role_updated',
          resourceType: 'org_role',
          resourceId: roleId,
          ip,
          metadata: {
            name: row.name,
            added: row.permissions.filter((p) => !before.has(p)),
            removed: existing.permissions.filter((p) => !after.has(p)),
          },
        });
        return toRoleDto(row);
      } catch (err) {
        if ((err as { code?: string }).code === '23505') deny(409, 'role_name_taken', 'A role with this name already exists.');
        throw err;
      }
    });
  }

  async deleteRole(user: Actor, roleId: string, ip?: string): Promise<void> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const actor = await this.requireActor(client, user);
      const existing = await this.lockRole(client, user.orgId, roleId);
      if (!canModifyRole(actor.permissions, existing.permissions, null)) {
        deny(403, 'target_more_powerful', 'You cannot delete a role that can do more than you can.');
      }
      try {
        await client.query('DELETE FROM org_roles WHERE org_id = $1::uuid AND id = $2::uuid', [user.orgId, roleId]);
      } catch (err) {
        // 23503: org_members still references it (ON DELETE RESTRICT).
        if ((err as { code?: string }).code === '23503') {
          deny(409, 'role_in_use', 'Move the members off this role before deleting it.');
        }
        throw err;
      }
      await writeAudit(client, {
        orgId: user.orgId,
        actorUserId: user.userId,
        action: 'rbac.role_deleted',
        resourceType: 'org_role',
        resourceId: roleId,
        ip,
        metadata: { name: existing.name, permissions: existing.permissions },
      });
    });
  }

  // ------------------------------------------------------------------ member role changes

  async assignMemberRole(
    user: Actor,
    targetUserId: string,
    input: AssignMemberRoleRequest,
    ip?: string,
  ): Promise<void> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const actor = await this.requireActor(client, user);
      const { target, ownerCount } = await this.lockForMemberChange(client, user.orgId, targetUserId);

      // 'member' may carry a custom role; 'owner' never does.
      const customRoleId = input.baseRole === 'member' ? input.customRoleId : null;
      let customPerms: string[] | null = null;
      if (customRoleId) {
        const role = await this.lockRole(client, user.orgId, customRoleId);
        customPerms = role.permissions;
      }

      const verdict = checkMemberChange({
        actorBaseRole: actor.baseRole,
        actorPermissions: actor.permissions,
        target: { baseRole: target.role, customRolePermissions: target.custom_permissions },
        next: { baseRole: input.baseRole, customRolePermissions: customPerms },
        ownerCount,
      });
      if (!verdict.ok) deny(verdict.reason === 'last_owner' ? 409 : 403, verdict.reason, DENIAL_TEXT[verdict.reason]);

      await client.query(
        `UPDATE org_members SET role = $3::text, custom_role_id = $4::uuid
          WHERE org_id = $1::uuid AND user_id = $2::uuid`,
        [user.orgId, targetUserId, input.baseRole, customRoleId],
      );
      await writeAudit(client, {
        orgId: user.orgId,
        actorUserId: user.userId,
        action: 'rbac.member_role_changed',
        resourceType: 'user',
        resourceId: targetUserId,
        ip,
        metadata: {
          from: { baseRole: target.role, customRoleId: target.custom_role_id },
          to: { baseRole: input.baseRole, customRoleId },
        },
      });
    });
  }

  async removeMember(user: Actor, targetUserId: string, ip?: string): Promise<void> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const actor = await this.requireActor(client, user);
      const { target, ownerCount } = await this.lockForMemberChange(client, user.orgId, targetUserId);
      const verdict = checkMemberChange({
        actorBaseRole: actor.baseRole,
        actorPermissions: actor.permissions,
        target: { baseRole: target.role, customRolePermissions: target.custom_permissions },
        next: null,
        ownerCount,
      });
      if (!verdict.ok) deny(verdict.reason === 'last_owner' ? 409 : 403, verdict.reason, DENIAL_TEXT[verdict.reason]);

      // Drop the SSO link too: a removed member must not be silently re-attached on the next sign-in
      // (and sso_complete_login refuses an identity without membership anyway).
      await client.query('DELETE FROM org_sso_identities WHERE org_id = $1::uuid AND user_id = $2::uuid', [
        user.orgId,
        targetUserId,
      ]);
      await client.query('DELETE FROM org_members WHERE org_id = $1::uuid AND user_id = $2::uuid', [
        user.orgId,
        targetUserId,
      ]);
      await writeAudit(client, {
        orgId: user.orgId,
        actorUserId: user.userId,
        action: 'rbac.member_removed',
        resourceType: 'user',
        resourceId: targetUserId,
        ip,
        metadata: { baseRole: target.role, customRoleId: target.custom_role_id },
      });
    });
  }

  // ------------------------------------------------------------------ internals

  /** The actor's live membership, read inside the change transaction. A removed actor is refused. */
  private async requireActor(client: PoolClient, user: Actor) {
    const eff = await this.loadEffective(client, user.orgId, user.userId);
    if (!eff) throw new ForbiddenException('Insufficient permission');
    return eff;
  }

  private assertGrantable(actor: ReadonlySet<string>, requested: readonly string[]): void {
    const v = validateRoleGrant(actor, requested);
    if (v.ok) return;
    const text: Record<typeof v.reason, string> = {
      unknown_permission: 'One of the selected permissions does not exist.',
      owner_only_permission: 'Some permissions are reserved for owners and cannot be put in a custom role.',
      cannot_grant_unheld: 'You cannot give a role a permission you do not have yourself.',
    };
    // Names of the offending ids help the role editor highlight them; they are catalogue ids, not user data.
    const safe = v.offending.filter(isPermissionId);
    const body = { message: text[v.reason], code: v.reason, offending: safe };
    if (v.reason === 'unknown_permission') throw new BadRequestException({ message: body.message, code: body.code });
    throw new ForbiddenException(body);
  }

  private async lockRole(client: PoolClient, orgId: string, roleId: string): Promise<RoleRow> {
    const res = await client.query<RoleRow>(
      `SELECT id, name, description, permissions, created_at, updated_at
         FROM org_roles WHERE org_id = $1::uuid AND id = $2::uuid FOR UPDATE`,
      [orgId, roleId],
    );
    const row = res.rows[0];
    if (!row) deny(404, 'role_not_found', 'That role does not exist.');
    return row;
  }

  /**
   * Locks ALL owner rows plus the target row (stable order: owners first), then counts owners. Two concurrent
   * "demote the other owner" requests serialise here, and the DB trigger enforces the same rule as a backstop.
   */
  private async lockForMemberChange(client: PoolClient, orgId: string, targetUserId: string) {
    const owners = await client.query<{ user_id: string }>(
      `SELECT user_id FROM org_members WHERE org_id = $1::uuid AND role = 'owner' ORDER BY id FOR UPDATE`,
      [orgId],
    );
    const target = await this.loadMember(client, orgId, targetUserId, true);
    if (!target) deny(404, 'member_not_found', 'That person is not a member of this organisation.');
    return { target, ownerCount: owners.rows.length };
  }
}

function toRoleDto(r: RoleRow): OrgRoleDto {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    // Re-filter on read so a stale id never reaches the UI as if it were valid.
    permissions: r.permissions.filter(isPermissionId),
    memberCount: Number(r.member_count ?? 0),
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}
