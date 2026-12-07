import { formatDateTime } from "../projects/format";
import { EVENT_LABEL, STATE_LABEL, ZERO_UUID } from "../../lib/remediation/guards";
import type { PatchEventDto } from "../../lib/remediation/types";

const stateText = (s: PatchEventDto["fromState"]) => (s ? (STATE_LABEL[s] ?? s) : null);

/** Who did it: the API sends a user id, not a name. The all-zero id is the system (worker, trigger). */
function actor(id: string): string {
  return id === ZERO_UUID ? "System" : `User ${id.slice(0, 8)}`;
}

/** Append-only history (GET /remediation/patches/:id/events), newest first. Typed reasons are shown as text. */
export function PatchHistory({ events }: { events: PatchEventDto[] }) {
  if (events.length === 0) return <p className="text-sm text-slate-700">No history yet.</p>;
  const sorted = [...events].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <ol className="space-y-3" data-testid="patch-history">
      {sorted.map((e) => {
        const reason = typeof e.detail?.reason === "string" ? e.detail.reason : null;
        const from = stateText(e.fromState);
        const to = stateText(e.toState);
        return (
          <li key={e.id} className="border-l-2 border-fixes-emerald-200 pl-3 text-sm">
            <p className="font-medium">{EVENT_LABEL[e.eventType] ?? e.eventType}</p>
            <p className="text-xs text-slate-600">
              {formatDateTime(e.createdAt)} · {actor(e.actorUserId)}
            </p>
            {to ? (
              <p className="text-xs text-slate-600">
                {from ? `${from} → ` : ""}
                {to}
              </p>
            ) : null}
            {reason ? <p className="mt-1 whitespace-pre-wrap break-words">Reason: {reason}</p> : null}
          </li>
        );
      })}
    </ol>
  );
}
