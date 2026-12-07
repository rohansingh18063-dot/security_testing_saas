"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { NothingRunsBanner, WillNotRunList, WillRunList } from "./PlanLists";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "./WizardShell";
import { useWizard } from "./WizardProvider";
import { formatEstimate } from "./plan-format";
import { usePlan } from "./usePlan";

export function PlanStep() {
  const router = useRouter();
  const { advance } = useWizard();
  const plan = usePlan();

  if (plan.isPending) {
    return <div role="status" aria-label="Building the plan" className="h-40 animate-pulse rounded-xl bg-audits-violet-50" />;
  }
  if (plan.error) {
    return (
      <div className="space-y-4">
        <ErrorNotice title="Could not build the plan" error={plan.error} onRetry={() => void plan.refetch()} />
        <Link href="/audits/new/modules" className={SECONDARY_BUTTON}>
          Back
        </Link>
      </div>
    );
  }

  const p = plan.data;
  return (
    <div className="space-y-6">
      {p.willRun.length === 0 ? <NothingRunsBanner /> : null}

      {p.warnings.length > 0 ? (
        <section aria-labelledby="warnings-title" className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-4 text-sm text-performance-amber-900">
          <h3 id="warnings-title" className="font-semibold">
            Warnings
          </h3>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {p.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <WillRunList plan={p} />
      <WillNotRunList plan={p} />

      <section aria-labelledby="estimate-title" className="grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
        <h3 id="estimate-title" className="sr-only">
          Time and cost
        </h3>
        <div>
          <p className="text-xs text-slate-700">Estimated time (rough estimate)</p>
          <p className="text-base font-medium">{formatEstimate(p.estimate.seconds)}</p>
          <p className="mt-1 text-xs text-slate-700">{p.estimate.note}</p>
        </div>
        <div>
          <p className="text-xs text-slate-700">AI cost</p>
          <p className="text-base font-medium">Not applicable in this version</p>
        </div>
      </section>

      <section aria-labelledby="policy-title" className="rounded-xl border border-audits-violet-200 bg-audits-violet-50 p-4 text-sm text-audits-violet-900">
        <h3 id="policy-title" className="font-semibold">
          Data policy in effect
        </h3>
        <p className="mt-1">{p.dataPolicy.description}</p>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Link href="/audits/new/modules" className={SECONDARY_BUTTON}>
          Back
        </Link>
        <button
          type="button"
          className={PRIMARY_BUTTON}
          onClick={() => {
            advance(2);
            router.push("/audits/new/permissions");
          }}
        >
          Continue to permissions
        </button>
      </div>
    </div>
  );
}
