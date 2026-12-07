"use client";

import { EmptyState } from "@/components/EmptyState";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useMembers, useSettingsMe } from "@/lib/settings-api";
import { primaryBtn, Skeleton } from "./SettingsFrame";

const ROLE_TEXT: Record<string, string> = {
  owner: "Owner: can change policy and retention, delete source and manage the organisation.",
  member: "Member: can create projects, run audits and read results. Cannot change organisation settings.",
};

export function MembersTable() {
  const members = useMembers();
  const me = useSettingsMe();
  const list = members.data?.members ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled aria-describedby="invite-later" className={primaryBtn}>
          Invite member
        </button>
        <span id="invite-later" className="text-sm text-slate-600">
          Coming later
        </span>
      </div>

      <section aria-labelledby="roles-title" className="space-y-1 rounded-xl border border-slate-200 bg-white p-4">
        <h2 id="roles-title" className="font-semibold">
          What the roles mean
        </h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
          {Object.entries(ROLE_TEXT).map(([k, v]) => (
            <li key={k}>{v}</li>
          ))}
        </ul>
      </section>

      {members.isPending ? (
        <Skeleton label="Loading members" />
      ) : members.error ? (
        <ErrorNotice title="Could not load members" error={members.error} onRetry={() => void members.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState title="No members found" description="This should not happen: every organisation has at least its owner." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Organisation members</caption>
            <thead className="bg-settings-cyan-50 text-settings-cyan-900">
              <tr>
                <th scope="col" className="px-3 py-2">Email</th>
                <th scope="col" className="px-3 py-2">Role</th>
              </tr>
            </thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.userId} className="border-t border-slate-200">
                  <td className="px-3 py-2">
                    {m.email}
                    {me.data?.user.id === m.userId ? <span className="ml-2 text-xs text-slate-600">(you)</span> : null}
                  </td>
                  <td className="px-3 py-2 capitalize">{m.role}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
