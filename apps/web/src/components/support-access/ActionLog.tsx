"use client";

import type { SupportActionDto } from "@audit/shared";
import { formatDateTime } from "@/components/projects/format";
import { Empty, StatusText } from "@/components/enterprise/ui";
import { describeAction, sortActions } from "@/lib/support-access/logic";

export function ActionLog({ actions }: { actions: SupportActionDto[] }) {
  if (actions.length === 0) return <Empty>Support staff have not done or tried anything with your account. This is the normal state.</Empty>;
  return (
    <ul className="space-y-2">
      {sortActions(actions).map((a) => (
        <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
          <StatusText tone={a.outcome === "allowed" ? "neutral" : "bad"}>{a.outcome === "allowed" ? "Allowed" : "Refused"}</StatusText>
          <span>{describeAction(a)}</span>
          <span className="text-xs text-slate-700">{`${formatDateTime(a.createdAt)} | staff ${a.staffId} | scope ${a.scope}${a.grantId ? ` | grant ${a.grantId}` : ""}`}</span>
        </li>
      ))}
    </ul>
  );
}
