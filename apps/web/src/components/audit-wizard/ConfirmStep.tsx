"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatShortHash } from "@/components/projects/format";
import { createAudit } from "@/lib/audit-plan-api";
import { PROJECTS_QUERY_KEY, useProjects } from "@/lib/projects-api";
import { NothingRunsBanner } from "./PlanLists";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "./WizardShell";
import { useWizard } from "./WizardProvider";
import { outcomeForReason } from "./plan-format";
import { usePlan } from "./usePlan";
import { toPlanRequest } from "./wizard-state";

const PROFILE_LABEL = { quick: "Quick", standard: "Standard", deep: "Deep", custom: "Custom" } as const;

export function ConfirmStep() {
  const router = useRouter();
  const qc = useQueryClient();
  const { state, finish } = useWizard();
  const plan = usePlan();
  const projects = useProjects();
  const req = toPlanRequest(state);

  const create = useMutation({
    mutationFn: () => createAudit(req!),
    onSuccess: (audit) => {
      // Clear the wizard without the step guard sending us back to step 1, then open progress.
      finish();
      void qc.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      router.push(`/audits/${encodeURIComponent(audit.id)}`);
    },
  });

  if (plan.isPending) {
    return <div role="status" aria-label="Building the summary" className="h-40 animate-pulse rounded-xl bg-audits-violet-50" />;
  }
  if (plan.error) {
    return <ErrorNotice title="Could not build the summary" error={plan.error} onRetry={() => void plan.refetch()} />;
  }

  const p = plan.data;
  const project = projects.data?.projects.find((x) => x.id === state.projectId);
  const snap = project?.snapshot;
  const notAssessed = p.willNotRun.filter((m) => outcomeForReason(m.reasonCode) === "not_assessed").length;
  const notApplicable = p.willNotRun.filter((m) => outcomeForReason(m.reasonCode) === "not_applicable").length;
  const notSelected = p.willNotRun.filter((m) => outcomeForReason(m.reasonCode) === null).length;
  const busy = create.isPending || create.isSuccess;

  return (
    <div className="space-y-6">
      {p.willRun.length === 0 ? <NothingRunsBanner /> : null}

      <dl className="grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-slate-700">Project</dt>
          <dd className="text-base font-medium">{project?.name ?? "Selected project"}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-700">Code</dt>
          <dd className="text-base font-medium">
            {snap ? (
              <>
                {snap.fileCount.toLocaleString()} files, <code title={snap.contentHash}>{formatShortHash(snap.contentHash)}</code>
              </>
            ) : (
              "Latest accepted ZIP"
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-700">Profile</dt>
          <dd className="text-base font-medium">{state.profile ? PROFILE_LABEL[state.profile] : ""}</dd>
        </div>
      </dl>

      <div className="grid gap-4 md:grid-cols-2">
        <section aria-labelledby="will-title" className="space-y-2 rounded-xl border border-fixes-emerald-200 bg-fixes-emerald-50 p-4 text-sm text-fixes-emerald-900">
          <h3 id="will-title" className="font-semibold">
            What will happen
          </h3>
          <ul className="list-disc space-y-1 pl-5">
            <li>We detect the languages, frameworks and tools in your code.</li>
            {p.willRun.length > 0 ? <li>{p.willRun.length} analysis {p.willRun.length === 1 ? "module" : "modules"} will run.</li> : null}
            {notAssessed > 0 ? <li>{notAssessed} {notAssessed === 1 ? "module is" : "modules are"} recorded as Not assessed.</li> : null}
            {notApplicable > 0 ? <li>{notApplicable} {notApplicable === 1 ? "module is" : "modules are"} recorded as Not applicable to your stack.</li> : null}
            {notSelected > 0 ? <li>{notSelected} {notSelected === 1 ? "module is" : "modules are"} not selected and not recorded.</li> : null}
          </ul>
        </section>
        <section aria-labelledby="wont-title" className="space-y-2 rounded-xl border border-slate-300 p-4 text-sm text-slate-900">
          <h3 id="wont-title" className="font-semibold">
            What will not happen
          </h3>
          <ul className="list-disc space-y-1 pl-5">
            {p.willRun.length === 0 ? <li>No module analyses your code, so there are no findings and no pass or fail result.</li> : null}
            <li>Your tests are not run and no live site is contacted.</li>
            <li>No AI is used in this version.</li>
            <li>Nothing is changed in your code.</li>
          </ul>
        </section>
      </div>

      {create.error ? <ErrorNotice title="Could not start the audit" error={create.error} /> : null}

      <div className="flex flex-wrap items-center gap-3">
        <Link href="/audits/new/permissions" className={SECONDARY_BUTTON} aria-disabled={busy}>
          Back
        </Link>
        <button type="button" className={PRIMARY_BUTTON} disabled={busy || req === null} onClick={() => create.mutate()}>
          {create.isPending ? "Starting..." : "Start audit"}
        </button>
      </div>
    </div>
  );
}
