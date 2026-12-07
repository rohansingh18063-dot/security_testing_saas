import Link from "next/link";
import { PIPELINE_STAGES, STATE_LABEL, stageOf } from "../../lib/remediation/guards";
import type { PatchDto } from "../../lib/remediation/types";
import { AiGeneratedLabel, VerificationBadge } from "./VerificationBadge";

function Card({ patch }: { patch: PatchDto }) {
  const first = patch.filesTouched[0];
  return (
    <li className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
      <Link href={`/remediation/${encodeURIComponent(patch.id)}`} className="block break-all text-sm font-medium text-fixes-emerald-700 underline">
        {first ?? "Proposed fix"}
        {patch.filesTouched.length > 1 ? ` and ${patch.filesTouched.length - 1} more` : ""}
      </Link>
      <p className="text-xs text-slate-600">
        {STATE_LABEL[patch.state]} · {patch.delivery === "pull_request" ? "pull request" : "file delivery"}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <AiGeneratedLabel origin={patch.origin} />
        <VerificationBadge patch={patch} />
      </div>
    </li>
  );
}

/** Pipeline board: Proposed, Approved, Applied or pull request opened, Verification finished (+ closed list). */
export function PipelineBoard({ patches }: { patches: PatchDto[] }) {
  const closed = patches.filter((p) => stageOf(p) === "closed");
  return (
    <div className="space-y-6">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4" data-testid="pipeline-board">
        {PIPELINE_STAGES.map((s) => {
          const items = patches.filter((p) => stageOf(p) === s.id);
          return (
            <section key={s.id} aria-label={s.label} className="space-y-2 rounded-xl border border-fixes-emerald-200 bg-fixes-emerald-50 p-3">
              <h2 className="text-sm font-semibold text-fixes-emerald-900">
                {s.label} ({items.length})
              </h2>
              {items.length === 0 ? (
                <p className="text-xs text-slate-600">Nothing here.</p>
              ) : (
                <ul className="space-y-2">
                  {items.map((p) => (
                    <Card key={p.id} patch={p} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      {closed.length > 0 ? (
        <section aria-label="Closed" className="space-y-2">
          <h2 className="font-heading text-lg font-semibold">Closed ({closed.length})</h2>
          <p className="text-sm text-slate-700">Rejected, failed or rolled back patches. They stay in the history.</p>
          <ul className="grid gap-2 md:grid-cols-2">
            {closed.map((p) => (
              <Card key={p.id} patch={p} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
