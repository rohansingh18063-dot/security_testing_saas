import type { ModuleCheckDto } from "@audit/shared";
import { OutcomeBadge } from "../../OutcomeBadge";
import { moduleCheckOutcome, moduleReasonText } from "./module-view";

/** The module's check with its five-state outcome and the reason when not assessed. */
export function ModuleChecks({
  checks,
  expected,
}: {
  checks: readonly ModuleCheckDto[];
  /** Check ids that must always be listed; a missing one shows as "not assessed". */
  expected: readonly { checkId: string; name: string }[];
}) {
  return (
    <section aria-labelledby="module-checks-title" className="space-y-2">
      <h2 id="module-checks-title" className="font-heading text-lg font-semibold">
        Checks
      </h2>
      <ul className="divide-y divide-slate-200 rounded-xl border border-security-rose-200">
        {expected.map((e) => {
          const check = checks.find((c) => c.checkId === e.checkId);
          const outcome = moduleCheckOutcome(check);
          const reason = moduleReasonText(check);
          return (
            <li key={e.checkId} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div>
                <p className="font-medium">{check?.name ?? e.name}</p>
                {reason ? <p className="text-sm text-slate-700">{reason}</p> : null}
              </div>
              <OutcomeBadge outcome={outcome} reason={check?.reasonCode ?? undefined} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
