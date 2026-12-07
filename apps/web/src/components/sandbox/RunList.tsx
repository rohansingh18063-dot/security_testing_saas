import Link from "next/link";
import type { SandboxRunDto } from "@audit/shared";
import { OutcomeBadge } from "../OutcomeBadge";
import { exitReason, formatDuration, limitsHit, outcomeReason, runOutcome, runTimeMs } from "../../lib/sandbox/logic";

/** List of sandbox runs. "Requested" is the only start-like time the API gives (no separate started time). Text only. */
export function RunList({ runs }: { runs: SandboxRunDto[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200" data-testid="run-list">
      <table className="min-w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs text-slate-700">
          <tr>
            <th scope="col" className="p-3">Result</th>
            <th scope="col" className="p-3">Requested</th>
            <th scope="col" className="p-3">Run time</th>
            <th scope="col" className="p-3">Exit reason</th>
            <th scope="col" className="p-3">Limits hit</th>
            <th scope="col" className="p-3">Details</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => {
            const hit = limitsHit(r);
            return (
              <tr key={r.id} className="border-t border-slate-200 align-top" data-run={r.id} data-status={r.status}>
                <td className="p-3">
                  <OutcomeBadge outcome={runOutcome(r)} reason={outcomeReason(r)} />
                </td>
                <td className="p-3">{r.requestedAt}</td>
                <td className="p-3">{r.status === "queued" || r.status === "running" ? "not finished" : formatDuration(runTimeMs(r))}</td>
                <td className="p-3">{exitReason(r)}</td>
                <td className="p-3">{hit.length === 0 ? "none reported" : hit.join("; ")}</td>
                <td className="p-3">
                  <Link href={`/sandbox/${encodeURIComponent(r.id)}`} className="text-fixes-emerald-700 underline">
                    Open run
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
