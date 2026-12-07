import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { OutcomeBadge, type Outcome } from "@/components/OutcomeBadge";
import type { CheckState } from "./architecture-view";

const OUTCOME_TEXT: Record<Outcome, string> = {
  passed: "",
  failed: "This check reported a problem, so no result is shown.",
  not_assessed: "This check did not run to the end, so nothing is drawn or listed. Not assessed is not the same as passed.",
  not_applicable: "This check does not apply to the files in this project, so there is nothing to show. This is not a pass.",
  error: "This check hit an error. No result is claimed.",
};

/**
 * What to show instead of results when the module did not run or its check is not "passed".
 * Never shows an empty result as if it were clean.
 */
export function CheckStatePanel({ state, moduleName }: { state: CheckState; moduleName: string }) {
  if (state.kind === "module_not_in_audit") {
    return (
      <EmptyState
        title={`${moduleName} was not part of this audit`}
        description={`Start a new audit and select the ${moduleName} module to see results here.`}
        action={
          <Link
            href="/audits/new"
            className="inline-flex min-h-[44px] items-center rounded-lg bg-architecture-indigo-700 px-4 text-sm font-medium text-white hover:bg-architecture-indigo-900 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700 focus:ring-offset-2"
          >
            Start an audit
          </Link>
        }
      />
    );
  }
  return (
    <section aria-label={`${moduleName} check result`} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-medium">{state.name}</p>
        <OutcomeBadge outcome={state.outcome} reason={state.reasonCode ?? undefined} />
      </div>
      {state.reason ? <p className="text-sm text-slate-700">{state.reason}</p> : null}
      <p className="text-sm text-slate-700">{OUTCOME_TEXT[state.outcome]}</p>
    </section>
  );
}
