import { z } from 'zod';

/**
 * Advanced RBAC (Phase 7a): the permission catalogue, the default roles and the PURE decision
 * rules for custom roles. Everything here is side-effect free so the privilege-escalation
 * invariants can be unit-tested without a database; the API (apps/api/src/rbac) calls these
 * inside a transaction that has locked the rows involved.
 *
 * Model
 *  - org_members.role stays 'owner' | 'member' (default roles unchanged; legacy @Roles routes
 *    keep working). A member may additionally carry ONE custom role (org_members.custom_role_id).
 *  - owner = every permission, always. member without a custom role = DEFAULT_MEMBER_PERMISSIONS.
 *  - member with a custom role = EXACTLY that role's permission list (it replaces, not adds to,
 *    the member default, so a custom role can be narrower: a read-only "viewer").
 *  - ownerOnly permissions can never be placed in a custom role.
 */

export type PermissionGroup = 'projects' | 'audits' | 'findings' | 'reports' | 'organisation' | 'security';

export type PermissionDef = {
  id: string;
  group: PermissionGroup;
  /** Plain-language name shown in the role editor. */
  label: string;
  /** One sentence: what holding this lets a person do. */
  description: string;
  /** True: only the 'owner' base role has it; it cannot be added to a custom role. */
  ownerOnly: boolean;
};

const p = (
  id: string,
  group: PermissionGroup,
  label: string,
  description: string,
  ownerOnly = false,
): PermissionDef => ({ id, group, label, description, ownerOnly });

/** The catalogue. Order is the display order. Adding an id here is a code change by design. */
export const PERMISSION_CATALOGUE = [
  p('projects.read', 'projects', 'View projects', 'See projects and their sources.'),
  p('projects.write', 'projects', 'Manage projects', 'Create, rename, archive projects and upload sources.'),
  p('audits.read', 'audits', 'View audits', 'See audit runs, progress and coverage.'),
  p('audits.run', 'audits', 'Start audits', 'Start and cancel audit runs.'),
  p('findings.read', 'findings', 'View findings', 'See findings and their evidence.'),
  p('findings.triage', 'findings', 'Triage findings', 'Acknowledge, suppress or comment on findings.'),
  p('reports.read', 'reports', 'View reports', 'Open generated reports.'),
  p('reports.export', 'reports', 'Export reports', 'Download reports and findings exports.'),
  p('members.read', 'organisation', 'View members and roles', 'See who is in the organisation and their roles.'),
  p('members.manage', 'organisation', 'Manage members', 'Change member roles and remove members.'),
  p('roles.manage', 'organisation', 'Manage custom roles', 'Create, edit and delete custom roles.'),
  p('integrations.manage', 'organisation', 'Manage integrations', 'Connect or disconnect GitHub and other integrations.'),
  p('policy.manage', 'organisation', 'Manage organisation policy', 'Change retention and feature opt-ins.'),
  p('audit_log.read', 'security', 'View the activity log', 'Read the organisation activity log.'),
  p('audit_log.export', 'security', 'Export the activity log', 'Download the activity log as CSV.'),
  p('sso.manage', 'security', 'Manage single sign-on', 'Configure the identity provider and allowed email domains.'),
  p('mfa_policy.manage', 'security', 'Manage two-factor policy', 'Require two-factor authentication for the organisation.'),
  p('remediation.read', 'findings', 'View remediation', 'See patch proposals, their history and pull requests.'),
  p('monitoring.manage', 'organisation', 'Manage scheduled audits', 'Create, change, pause and delete monitoring schedules.'),
  p('notifications.manage', 'organisation', 'Manage notifications', 'Add, change, test and delete notification destinations.'),
  // Owner-only: never delegable.
  p('sso.enforce', 'security', 'Enforce single sign-on', 'Turn off password sign-in for everyone.', true),
  p('org.billing', 'organisation', 'Billing and plan', 'Change the plan and payment details.', true),
  p('keys.manage', 'security', 'Manage encryption keys', 'Bring-your-own-key and private model endpoints.', true),
  p('ai.settings.manage', 'security', 'Manage AI settings', 'Change organisation AI provider, budget and policy.', true),
  p('residency.manage', 'security', 'Manage data residency', 'Change the organisation data region.', true),
  p('sandbox.manage', 'security', 'Manage the sandbox gate', 'Opt in or out of sandbox runs and acknowledge the gate.', true),
  p('live.manage', 'security', 'Manage live scanning', 'Live-scan opt-in, target ownership proof and caps.', true),
  p('support_access.manage', 'security', 'Manage support access', 'Grant or revoke time-boxed vendor support access.', true),
  p('compliance.manage', 'security', 'Manage compliance readiness', 'View readiness state, record customer-attested evidence links and download the readiness report.', true),
  p('github_write.manage', 'organisation', 'Manage GitHub write access', 'Opt in to or revoke GitHub write scope.', true),
  p('remediation.approve', 'findings', 'Approve patches', 'Approve or reject proposed patches.', true),
  p('remediation.apply', 'findings', 'Apply and verify patches', 'Mark patches applied, verify, roll back and open pull requests.', true),
  p('org.delete', 'organisation', 'Delete the organisation', 'Permanently delete the organisation.', true),
  p('org.transfer_ownership', 'organisation', 'Add or remove owners', 'Make someone an owner or remove an owner.', true),
] as const satisfies readonly PermissionDef[];

export type PermissionId = (typeof PERMISSION_CATALOGUE)[number]['id'];

export const ALL_PERMISSION_IDS: readonly PermissionId[] = PERMISSION_CATALOGUE.map((d) => d.id);
const KNOWN = new Set<string>(ALL_PERMISSION_IDS);
const OWNER_ONLY = new Set<string>(PERMISSION_CATALOGUE.filter((d) => d.ownerOnly).map((d) => d.id));

export function isPermissionId(v: unknown): v is PermissionId {
  return typeof v === 'string' && KNOWN.has(v);
}
export function isOwnerOnlyPermission(id: string): boolean {
  return OWNER_ONLY.has(id);
}

/**
 * Default 'member' (no custom role): everything a member can do today, i.e. everything that is
 * not an owner-guarded action. Integrator: every route that is `@Roles('owner')` today must be
 * given a @RequirePermission that is NOT in this list (or owner-only), or members would pass it.
 */
export const DEFAULT_MEMBER_PERMISSIONS: readonly PermissionId[] = [
  'projects.read',
  'projects.write',
  'audits.read',
  'audits.run',
  'findings.read',
  'findings.triage',
  'reports.read',
  'reports.export',
  'members.read',
  'remediation.read',
];

export type BaseRole = 'owner' | 'member';

/** Effective permission set of one membership. `customRolePermissions` null = no custom role. */
export function effectivePermissions(
  baseRole: BaseRole,
  customRolePermissions: readonly string[] | null,
): ReadonlySet<PermissionId> {
  if (baseRole === 'owner') return new Set(ALL_PERMISSION_IDS);
  if (customRolePermissions === null) return new Set(DEFAULT_MEMBER_PERMISSIONS);
  // Re-filter on read: an id removed from the catalogue, or an owner-only id that somehow got
  // stored, is ignored (fail closed) rather than trusted.
  return new Set(customRolePermissions.filter((id): id is PermissionId => isPermissionId(id) && !OWNER_ONLY.has(id)));
}

export type GrantDenial =
  | { ok: true }
  | { ok: false; reason: 'unknown_permission' | 'owner_only_permission' | 'cannot_grant_unheld'; offending: string[] };

/**
 * Role CONTENT check (create/edit): every requested id must exist, must not be owner-only, and
 * must be held by the actor. "You cannot grant a permission you lack."
 */
export function validateRoleGrant(actor: ReadonlySet<string>, requested: readonly string[]): GrantDenial {
  const unknown = requested.filter((id) => !KNOWN.has(id));
  if (unknown.length) return { ok: false, reason: 'unknown_permission', offending: unknown };
  const ownerOnly = requested.filter((id) => OWNER_ONLY.has(id));
  if (ownerOnly.length) return { ok: false, reason: 'owner_only_permission', offending: ownerOnly };
  const unheld = requested.filter((id) => !actor.has(id));
  if (unheld.length) return { ok: false, reason: 'cannot_grant_unheld', offending: unheld };
  return { ok: true };
}

/**
 * Editing or deleting an existing role: the actor must hold EVERYTHING the role currently has
 * (plus what it will have). Otherwise a user holding only roles.manage could rewrite or delete
 * a more powerful role that someone else relies on, or change what an admin can do.
 */
export function canModifyRole(
  actor: ReadonlySet<string>,
  existing: readonly string[],
  next: readonly string[] | null,
): boolean {
  const need = new Set<string>([...existing, ...(next ?? [])]);
  for (const id of need) if (!actor.has(id)) return false;
  return true;
}

export type MemberState = { baseRole: BaseRole; customRolePermissions: readonly string[] | null };

export type MemberChangeDenial =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'owner_required' // touching an owner or creating one needs an owner
        | 'target_more_powerful' // target holds something the actor lacks
        | 'cannot_grant_unheld' // new role has something the actor lacks
        | 'last_owner'; // would leave the organisation with zero owners
      offending?: string[];
    };

/**
 * Role change or removal of a member. `next` null = removal.
 * `ownerCount` is the number of owners counted AFTER the caller locked the owner rows.
 * Order matters only for which reason is reported; every failing rule denies.
 */
export function checkMemberChange(input: {
  actorBaseRole: BaseRole;
  actorPermissions: ReadonlySet<string>;
  target: MemberState;
  next: MemberState | null;
  ownerCount: number;
}): MemberChangeDenial {
  const { actorBaseRole, actorPermissions, target, next, ownerCount } = input;
  const targetIsOwner = target.baseRole === 'owner';
  const nextIsOwner = next?.baseRole === 'owner';

  // Rule 1: owners are created and removed only by owners (also covers an owner demoting themselves).
  if ((targetIsOwner || nextIsOwner) && actorBaseRole !== 'owner') return { ok: false, reason: 'owner_required' };

  // Rule 2: cannot modify someone more powerful than you.
  const targetPerms = effectivePermissions(target.baseRole, target.customRolePermissions);
  const beyond = [...targetPerms].filter((id) => !actorPermissions.has(id));
  if (beyond.length) return { ok: false, reason: 'target_more_powerful', offending: beyond };

  // Rule 3: cannot hand out what you lack (the new effective set must be within yours).
  if (next) {
    const nextPerms = effectivePermissions(next.baseRole, next.customRolePermissions);
    const unheld = [...nextPerms].filter((id) => !actorPermissions.has(id));
    if (unheld.length) return { ok: false, reason: 'cannot_grant_unheld', offending: unheld };
  }

  // Rule 4: the last owner can be neither demoted nor removed.
  if (targetIsOwner && !nextIsOwner && ownerCount <= 1) return { ok: false, reason: 'last_owner' };

  return { ok: true };
}

// ---------------------------------------------------------------- wire schemas

export const RoleNameSchema = z
  .string()
  .trim()
  .min(2)
  .max(40)
  // Text only, rendered as text by the web app; no angle brackets or control characters.
  .regex(/^[\p{L}\p{N} ._'()&/-]+$/u, 'Use letters, numbers, spaces and . _ - ( ) & / only');

const PermissionListSchema = z
  .array(z.string().min(1).max(64))
  .max(64)
  .transform((a) => [...new Set(a)]);

export const CreateRoleRequestSchema = z.object({
  name: RoleNameSchema,
  description: z.string().trim().max(200).default(''),
  permissions: PermissionListSchema,
});
export type CreateRoleRequest = z.infer<typeof CreateRoleRequestSchema>;

export const UpdateRoleRequestSchema = CreateRoleRequestSchema;
export type UpdateRoleRequest = z.infer<typeof UpdateRoleRequestSchema>;

export const AssignMemberRoleRequestSchema = z.object({
  baseRole: z.enum(['owner', 'member']),
  /** Only meaningful with baseRole 'member'; null/omitted = the default member role. */
  customRoleId: z.string().uuid().nullable().default(null),
});
export type AssignMemberRoleRequest = z.infer<typeof AssignMemberRoleRequestSchema>;

export type PermissionCatalogueResponse = {
  permissions: PermissionDef[];
  defaultMemberPermissions: PermissionId[];
};

export type OrgRoleDto = {
  id: string;
  name: string;
  description: string;
  permissions: PermissionId[];
  memberCount: number;
  createdAt: string;
  updatedAt: string;
};
export type OrgRoleListResponse = { roles: OrgRoleDto[] };

export type RbacMemberDto = {
  userId: string;
  email: string;
  baseRole: BaseRole;
  customRoleId: string | null;
  customRoleName: string | null;
};
export type RbacMemberListResponse = { members: RbacMemberDto[] };

/** GET /v1/rbac/me: for hiding buttons only. The server re-checks every request. */
export type MyPermissionsResponse = { baseRole: BaseRole; permissions: PermissionId[] };

/** Stable error codes the API returns in 403/409 bodies for the role screens. */
export const RBAC_ERROR_CODES = [
  'unknown_permission',
  'owner_only_permission',
  'cannot_grant_unheld',
  'owner_required',
  'target_more_powerful',
  'last_owner',
  'role_in_use',
  'role_name_taken',
  'role_not_found',
  'member_not_found',
] as const;
export type RbacErrorCode = (typeof RBAC_ERROR_CODES)[number];
