"use client";

import { useState } from "react";
import { Field, inputCls, primaryBtn, quietBtn } from "./ui";
import { groupPermissions, validateRoleDraft } from "@/lib/enterprise/logic";
import type { CreateRoleRequest, PermissionDef } from "@/lib/enterprise/types";

/**
 * Create/edit form for a custom role. Permission ids come from GET /rbac/permissions.
 * Owner-only permissions are listed but cannot be ticked (the API refuses them). A permission the signed-in person does
 * not hold is also disabled ("you cannot grant what you lack"); the server enforces both rules again.
 */
export function RoleEditor({
  initial,
  catalogue,
  grantable,
  pending,
  onSave,
  onCancel,
}: {
  initial: CreateRoleRequest;
  catalogue: readonly PermissionDef[];
  /** Ids the actor may put in a role (see grantablePermissionIds). */
  grantable: ReadonlySet<string>;
  pending?: boolean;
  onSave: (d: CreateRoleRequest) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<CreateRoleRequest>(initial);
  const [error, setError] = useState<string | null>(null);
  const toggle = (id: string) =>
    setDraft((d) => ({ ...d, permissions: d.permissions.includes(id) ? d.permissions.filter((k) => k !== id) : [...d.permissions, id] }));

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const err = validateRoleDraft(draft, catalogue);
        setError(err);
        if (!err) onSave({ ...draft, name: draft.name.trim(), description: draft.description.trim() });
      }}
    >
      <Field id="role-name" label="Role name" hint="2 to 40 characters. Letters, numbers, spaces and . _ - ( ) & / only.">
        <input id="role-name" className={inputCls} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={40} />
      </Field>
      <Field id="role-desc" label="What is this role for? (optional)">
        <input id="role-desc" className={inputCls} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} maxLength={200} />
      </Field>
      <p className="text-xs text-slate-700">A member with a custom role gets exactly the permissions ticked here, nothing more.</p>
      {catalogue.length === 0 ? (
        <p className="text-sm text-slate-800">The permission list could not be loaded, so a role cannot be saved.</p>
      ) : (
        groupPermissions(catalogue).map(({ group, items }) => (
          <fieldset key={group} className="space-y-1 rounded-lg border border-slate-200 p-3">
            <legend className="px-1 text-sm font-semibold capitalize">{group}</legend>
            {items.map((p) => {
              const checked = draft.permissions.includes(p.id);
              const blocked = p.ownerOnly ? "Owner only. It cannot be put in a custom role." : !grantable.has(p.id) ? "You do not hold this permission, so you cannot give it." : null;
              // A blocked permission already in the role stays untickable-off but visible; unticking is allowed.
              const disabled = blocked !== null && !checked;
              return (
                <label key={p.id} className="flex min-h-[44px] items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1 h-4 w-4" checked={checked} disabled={disabled} onChange={() => toggle(p.id)} />
                  <span>
                    <span className="font-medium">{p.label}</span>
                    <span className="block text-xs text-slate-700">{p.description}</span>
                    {blocked ? <span className="block text-xs font-medium text-slate-800">{blocked}</span> : null}
                  </span>
                </label>
              );
            })}
          </fieldset>
        ))
      )}
      {error ? <p role="alert" className="text-sm text-security-rose-900">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending || catalogue.length === 0} className={primaryBtn}>{pending ? "Saving..." : "Save role"}</button>
        <button type="button" onClick={onCancel} className={quietBtn}>Cancel</button>
      </div>
    </form>
  );
}
