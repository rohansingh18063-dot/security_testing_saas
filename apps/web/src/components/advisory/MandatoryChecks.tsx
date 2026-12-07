import { OutcomeBadge } from "@/components/OutcomeBadge";
import { humaniseCode, normaliseOutcome } from "@/lib/advisory/readiness";
import type { ReadinessItem, ReadinessResult } from "@/lib/advisory/types";

function Row({ item }: { item: ReadinessItem }) {
  const reason = humaniseCode(item.reasonCode);
  return (
    <li className="flex flex-wrap items-start gap-3 rounded-lg border border-slate-200 bg-white p-3">
      <OutcomeBadge outcome={normaliseOutcome(item.outcome)} reason={item.reasonCode || undefined} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{item.name}</p>
        <p className="text-xs text-slate-600">
          Module {item.moduleId}, {item.tier === "mandatory" ? "mandatory" : "recommended"}
          {reason ? `, ${reason}` : ""}
        </p>
      </div>
    </li>
  );
}

function Group({ id, title, hint, items }: { id: string; title: string; hint: string; items: ReadinessItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="font-heading text-lg font-semibold">
        {title} ({items.length})
      </h2>
      <p className="text-sm text-slate-700">{hint}</p>
      <ul className="space-y-2">
        {items.map((c) => (
          <Row key={`${c.moduleId}:${c.checkId}`} item={c} />
        ))}
      </ul>
    </section>
  );
}

/**
 * The three lists the API returns: mandatory blockers, recommended gaps, and everything not assessed.
 * The API does not itemise checks that passed, so none are listed here and nothing is shown with a pass look.
 */
export function MandatoryChecks({ result }: { result: ReadinessResult }) {
  const empty = result.mandatoryBlockers.length + result.recommendedGaps.length + result.unassessedScope.length === 0;
  return (
    <div className="space-y-6">
      <Group id="blockers-title" title="Blockers" hint="These mandatory checks failed, errored or were not assessed. They stop the verdict until they are fixed or assessed." items={result.mandatoryBlockers} />
      <Group id="gaps-title" title="Recommended checks that are open" hint="These are not blocking, but they are failed, errored or not assessed." items={result.recommendedGaps} />
      <Group id="unassessed-title" title="Not assessed or errored" hint="Nobody looked at these, or the check failed to run. Not assessed is not the same as passed." items={result.unassessedScope} />
      {empty ? (
        <p className="text-sm text-slate-700">
          No open items were listed. Checks that passed are counted but not itemised here.
        </p>
      ) : null}
    </div>
  );
}
