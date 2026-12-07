import Link from "next/link";
import { getModuleInfo, type ScoreSummaryDto } from "@audit/shared";
import { FormulaPopover } from "./FormulaPopover";
import { pct, scoreText } from "./format";

function PartialBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-500 bg-white px-2 py-0.5 text-xs font-medium text-slate-900">
      <span aria-hidden="true">◐</span> Partial assessment
    </span>
  );
}

function Tile({
  title,
  score,
  coverage,
  partial,
  hidden,
}: {
  title: string;
  score: number | null;
  coverage: number;
  partial: boolean;
  hidden: boolean;
}) {
  return (
    <div className="space-y-2 rounded-xl border border-overview-blue-200 bg-white p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {hidden || score === null ? (
        <p className="text-lg font-semibold text-slate-700">n/a - insufficient coverage</p>
      ) : (
        <p className="text-3xl font-semibold text-overview-blue-900">
          {scoreText(score)}
          <span className="text-base font-normal text-slate-600"> / 100</span>
        </p>
      )}
      <p className="text-xs text-slate-700">Coverage {pct(coverage)} of planned checks</p>
      {partial ? <PartialBadge /> : null}
    </div>
  );
}

/** Overall tile plus one per module, each with its coverage and the Partial badge. */
export function ScoreTiles({ scores }: { scores: ScoreSummaryDto | null }) {
  if (!scores) {
    return (
      <section aria-labelledby="scores-title" className="space-y-2 rounded-xl border border-dashed border-slate-300 p-4">
        <h2 id="scores-title" className="font-heading text-lg font-semibold">
          Scores
        </h2>
        <p className="text-sm text-slate-700">
          No scores yet. They are calculated when an audit finishes, and always shown with how much of the audit was
          assessed.
        </p>
      </section>
    );
  }
  return (
    <section aria-labelledby="scores-title" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="scores-title" className="font-heading text-lg font-semibold">
          Scores from the latest audit
        </h2>
        <Link href={`/audits/${encodeURIComponent(scores.auditId)}`} className="text-sm font-medium text-overview-blue-700 underline">
          Open this audit
        </Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
          title="Overall"
          score={scores.overall.score}
          coverage={scores.overall.coverage}
          partial={scores.overall.partial}
          hidden={scores.overall.score === null}
        />
        {scores.modules.map((m) => (
          <Tile
            key={m.moduleId}
            title={getModuleInfo(m.moduleId)?.name ?? `Module ${m.moduleId}`}
            score={m.score}
            coverage={m.coverage}
            partial={m.partial}
            hidden={m.displayed !== "score"}
          />
        ))}
      </div>
      <FormulaPopover summary={scores} />
    </section>
  );
}
