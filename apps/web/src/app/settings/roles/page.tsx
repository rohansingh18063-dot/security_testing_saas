"use client";

import { useState } from "react";
import { canModifyRole } from "@audit/shared";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { RoleEditor } from "@/components/enterprise/RoleEditor";
import { ConfirmDialog, Empty, PageFrame, QueryBoundary, Section, StatusText, dangerBtn, inputCls, primaryBtn, quietBtn } from "@/components/enterprise/ui";
import {
  useAssignMemberRole,
  useCreateRole,
  useDeleteRole,
  useMyPermissions,
  useOrgRoles,
  usePermissionCatalogue,
  useRbacMembers,
  useRemoveMember,
  useUpdateRole,
} from "@/lib/enterprise/api";
import { CONFIRM, grantablePermissionIds, hasPermission, memberRoleValue, parseMemberRoleValue } from "@/lib/enterprise/logic";
import type { OrgRoleDto, PermissionDef, RbacMemberDto } from "@/lib/enterprise/types";

function RolesSection({ roles, catalogue, actorPermissions }: { roles: OrgRoleDto[]; catalogue: PermissionDef[]; actorPermissions: readonly string[] }) {
  const create = useCreateRole();
  const update = useUpdateRole();
  const del = useDeleteRole();
  const [editing, setEditing] = useState<OrgRoleDto | "new" | null>(null);
  const [deleting, setDeleting] = useState<OrgRoleDto | null>(null);
  const canManage = hasPermission(actorPermissions, "roles.manage");
  const grantable = grantablePermissionIds(catalogue, actorPermissions);
  const label = new Map(catalogue.map((p) => [p.id, p.label]));
  const held = new Set(actorPermissions);

  return (
    <Section id="roles" title="Custom roles">
      <p className="text-sm text-slate-800">
        There are two built-in roles. An owner can do everything. A member can use projects, audits, findings and reports. A custom role replaces the member
        permissions with exactly the list you choose, so it can be narrower, for example read-only.
      </p>
      {roles.length === 0 ? (
        <Empty>No custom roles yet.</Empty>
      ) : (
        <ul className="space-y-3">
          {roles.map((r) => {
            const modifiable = canManage && canModifyRole(held, r.permissions, null);
            return (
              <li key={r.id} className="space-y-1 rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{r.name}</span>
                  <StatusText>{`${r.memberCount} ${r.memberCount === 1 ? "member" : "members"}`}</StatusText>
                </div>
                {r.description ? <p className="text-sm text-slate-800">{r.description}</p> : null}
                <p className="text-xs text-slate-700">{r.permissions.map((id) => label.get(id) ?? id).join(", ") || "No permissions"}</p>
                {canManage && !modifiable ? <p className="text-xs text-slate-700">This role holds permissions you do not have, so you cannot change or delete it.</p> : null}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" className={quietBtn} disabled={!modifiable} onClick={() => setEditing(r)}>Edit</button>
                  <button type="button" className={dangerBtn} disabled={!modifiable} onClick={() => setDeleting(r)}>Delete</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing ? (
        <RoleEditor
          key={editing === "new" ? "new" : editing.id}
          initial={editing === "new" ? { name: "", description: "", permissions: [] } : { name: editing.name, description: editing.description, permissions: [...editing.permissions] }}
          catalogue={catalogue}
          grantable={grantable}
          pending={create.isPending || update.isPending}
          onCancel={() => setEditing(null)}
          onSave={(draft) => {
            const done = { onSuccess: () => setEditing(null) };
            if (editing === "new") create.mutate(draft, done);
            else update.mutate({ id: editing.id, draft }, done);
          }}
        />
      ) : (
        <button type="button" className={primaryBtn} disabled={!canManage} onClick={() => setEditing("new")}>New role</button>
      )}
      {!canManage ? <p className="text-xs text-slate-700">Creating and changing roles needs the &quot;Manage custom roles&quot; permission.</p> : null}
      {create.error ? <ErrorNotice title="The role was not created" error={create.error} /> : null}
      {update.error ? <ErrorNotice title="The role was not saved" error={update.error} /> : null}
      {del.error ? <ErrorNotice title="The role was not deleted" error={del.error} /> : null}
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete the role "${deleting?.name ?? ""}"?`}
        phrase={CONFIRM.roleDelete}
        confirmLabel="Delete role"
        pending={del.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && del.mutate(deleting.id, { onSettled: () => setDeleting(null) })}
      >
        <p>A role that still has members cannot be deleted. Move those members to another role first.</p>
      </ConfirmDialog>
    </Section>
  );
}

function MembersSection({ members, roles, actorPermissions }: { members: RbacMemberDto[]; roles: OrgRoleDto[]; actorPermissions: readonly string[] }) {
  const assign = useAssignMemberRole();
  const remove = useRemoveMember();
  const canManage = hasPermission(actorPermissions, "members.manage");
  const [pending, setPending] = useState<{ member: RbacMemberDto; value: string } | null>(null);
  const [removing, setRemoving] = useState<RbacMemberDto | null>(null);

  const apply = (member: RbacMemberDto, value: string) => {
    const parsed = parseMemberRoleValue(value);
    if (!parsed) return;
    assign.mutate({ userId: member.userId, ...parsed }, { onSettled: () => setPending(null) });
  };

  return (
    <Section id="members" title="Members">
      {members.length === 0 ? (
        <Empty>No members to show.</Empty>
      ) : (
        <ul className="space-y-3">
          {members.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 p-3">
              <span className="min-w-0 flex-1 break-all text-sm font-medium">{m.email}</span>
              <label htmlFor={`role-${m.userId}`} className="sr-only">{`Role for ${m.email}`}</label>
              <select
                id={`role-${m.userId}`}
                className={`${inputCls} max-w-[14rem]`}
                value={memberRoleValue(m)}
                disabled={!canManage || assign.isPending}
                onChange={(e) => {
                  const value = e.target.value;
                  // Touching an owner, or creating one, is a high-impact change: ask first.
                  if (m.baseRole === "owner" || value === "owner") setPending({ member: m, value });
                  else apply(m, value);
                }}
              >
                <option value="owner">Owner</option>
                <option value="member">Member (default)</option>
                {roles.map((r) => <option key={r.id} value={`member:${r.id}`}>{r.name}</option>)}
              </select>
              <button type="button" className={dangerBtn} disabled={!canManage} onClick={() => setRemoving(m)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {!canManage ? <p className="text-xs text-slate-700">Changing members needs the &quot;Manage members&quot; permission.</p> : null}
      {assign.error ? <ErrorNotice title="The role was not changed" error={assign.error} /> : null}
      {remove.error ? <ErrorNotice title="The member was not removed" error={remove.error} /> : null}
      <ConfirmDialog
        open={pending !== null}
        title="Change an owner?"
        phrase={CONFIRM.memberOwnerChange}
        confirmLabel="Change role"
        pending={assign.isPending}
        onCancel={() => setPending(null)}
        onConfirm={() => pending && apply(pending.member, pending.value)}
      >
        <p>{`This adds or removes owner rights for ${pending?.member.email ?? "this person"}. Owners can do everything, including billing and deleting the organisation. The last owner cannot be demoted.`}</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={removing !== null}
        title="Remove this member?"
        phrase={CONFIRM.memberRemove}
        confirmLabel="Remove member"
        pending={remove.isPending}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.userId, { onSettled: () => setRemoving(null) })}
      >
        <p>{`${removing?.email ?? "This person"} loses access to the organisation straight away.`}</p>
      </ConfirmDialog>
    </Section>
  );
}

export default function RolesPage() {
  const me = useMyPermissions();
  const catalogue = usePermissionCatalogue();
  const roles = useOrgRoles();
  const members = useRbacMembers();
  return (
    <PageFrame
      path="/settings/roles"
      title="Roles and members"
      intro={
        <>
          <p>Decide who can do what. Owners can do everything. Members get a standard set of permissions, or exactly the permissions of a custom role you give them.</p>
          <p className="mt-1">Nobody can give a permission they do not have themselves, and every change is checked again on the server.</p>
        </>
      }
    >
      <QueryBoundary query={me} label="your permissions" forbiddenWhat="roles and members">
        {(mine) => (
          <>
            <QueryBoundary query={catalogue} label="the permission list" forbiddenWhat="roles">
              {(cat) => (
                <QueryBoundary query={roles} label="roles" forbiddenWhat="roles">
                  {(r) => (
                    <>
                      <RolesSection roles={r.roles} catalogue={cat.permissions} actorPermissions={mine.permissions} />
                      <QueryBoundary query={members} label="members" forbiddenWhat="the member list">
                        {(m) => <MembersSection members={m.members} roles={r.roles} actorPermissions={mine.permissions} />}
                      </QueryBoundary>
                    </>
                  )}
                </QueryBoundary>
              )}
            </QueryBoundary>
          </>
        )}
      </QueryBoundary>
    </PageFrame>
  );
}
