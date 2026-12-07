import { formatDateTime } from "@/components/projects/format";
import { actionLabel, reasonCopy } from "@/lib/live/gates";
import type { LiveAuditEntryDto } from "@/lib/live/types";

const OUTCOME_LABEL: Record<LiveAuditEntryDto["outcome"], string> = { allowed: "Allowed", refused: "Refused", info: "Recorded" };
const ACTOR_LABEL: Record<LiveAuditEntryDto["actorType"], string> = { user: "A person", worker: "The scanner", system: "The platform" };

/** Append-only history of live actions, newest first as sent by the API. Reason codes become plain sentences. */
export function ActionHistory({ entries }: { entries: readonly LiveAuditEntryDto[] }) {
  if (entries.length === 0) {
    return (
      <p className="text-sm text-slate-700" data-testid="history-empty">
        No live actions yet. Every site check, limit change, stop and scan will be listed here.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white" data-testid="history-list">
      {entries.map((e) => (
        <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3 text-sm">
          <span className="font-medium">{actionLabel(e.action)}</span>
          <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-xs">{OUTCOME_LABEL[e.outcome]}</span>
          {e.host ? <span className="break-all text-xs text-slate-600">{e.host}</span> : null}
          {e.reasonCode ? <span className="text-xs text-slate-700">{reasonCopy(e.reasonCode)}</span> : null}
          <span className="text-xs text-slate-600">
            {ACTOR_LABEL[e.actorType]} · {formatDateTime(e.createdAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}
