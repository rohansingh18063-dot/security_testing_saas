import type { AuditPlan } from "@audit/shared";
import { OutcomeBadge } from "@/components/OutcomeBadge";
import { outcomeForReason } from "./plan-format";

/** Shown whenever nothing in the plan can actually analyse code, so no result can read as clean. */
export function NothingRunsBanner() {
  return (
    <div role="alert" className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-4 text-sm text-performance-amber-900">
      <p className="font-semibold">No analysis module will run in this audit</p>
      <p className="mt-1">
        Either none of the selected modules is built yet, or none can run with your settings. This audit will detect
        your stack and record every module as Not assessed. It will not tell you your
        code is safe, because nothing checked it.
      </p>
    </div>
  );
}

export function WillRunList({ plan }: { plan: AuditPlan }) {
  return (
    <section aria-labelledby="will-run-title" className="space-y-2">
      <h3 id="will-run-title" className="font-heading text-base font-semibold">
        Will run ({plan.willRun.length})
      </h3>
      {plan.willRun.length === 0 ? (
        <p className="text-sm text-slate-700">No analysis module will run in this audit.</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
          {plan.willRun.map((m) => (
            <li key={m.moduleId} className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="font-medium text-slate-900">
                {m.moduleId} {m.name}
              </span>
              <span className="text-xs text-slate-700">Mode {m.mode}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WillNotRunList({ plan }: { plan: AuditPlan }) {
  return (
    <section aria-labelledby="will-not-run-title" className="space-y-2">
      <h3 id="will-not-run-title" className="font-heading text-base font-semibold">
        Will NOT run, and why ({plan.willNotRun.length})
      </h3>
      {plan.willNotRun.length === 0 ? (
        <p className="text-sm text-slate-700">Every selected module will run.</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
          {plan.willNotRun.map((m) => {
            const outcome = outcomeForReason(m.reasonCode);
            return (
              <li key={m.moduleId} className="space-y-1 px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-900">
                    {m.moduleId} {m.name}
                  </span>
                  {outcome ? (
                    <OutcomeBadge outcome={outcome} reason={m.reasonCode} />
                  ) : (
                    <span className="rounded-full border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700">Not selected</span>
                  )}
                </div>
                <p className="text-slate-700">{m.reason}</p>
                {m.howToEnable ? <p className="text-slate-700">How to enable: {m.howToEnable}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
