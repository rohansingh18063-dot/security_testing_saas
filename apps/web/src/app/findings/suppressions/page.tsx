"use client";

import type { SuppressionDto } from "@audit/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { DialogShell, primaryBtn, secondaryBtn } from "@/components/suppressions/DialogShell";
import { SuppressionCreateDialog } from "@/components/suppressions/SuppressionCreateDialog";
import { SuppressionsTable } from "@/components/suppressions/SuppressionsTable";
import { ApiError } from "@/lib/api-client";
import { useProjects } from "@/lib/projects-api";
import { useEndSuppression, useSuppressions } from "@/lib/suppressions-api";

const orangeBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-findings-orange-700 px-4 text-sm font-medium text-white hover:bg-findings-orange-900 focus:outline-none focus:ring-2 focus:ring-findings-orange-700 focus:ring-offset-2";

/** Confirmation before ending a suppression (the row stays as history). */
function EndDialog({ suppression, onClose }: { suppression: SuppressionDto; onClose: () => void }) {
  const end = useEndSuppression();
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogShell
      title="End this suppression now?"
      description="It stops applying to future audits. Findings it already marked as accepted risk keep that status; reopen them from the finding page if needed. The suppression stays in the list as history."
      busy={end.isPending}
      onClose={onClose}
    >
      {() => (
        <>
          {error ? (
            <p role="alert" className="text-sm text-security-rose-900">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" data-initial-focus disabled={end.isPending} onClick={onClose} className={secondaryBtn}>
              Cancel
            </button>
            <button
              type="button"
              disabled={end.isPending}
              className={primaryBtn}
              onClick={() =>
                end.mutate(suppression.id, {
                  onSuccess: onClose,
                  onError: (e) => setError(e instanceof ApiError ? e.message : "Could not end the suppression. Please try again."),
                })
              }
            >
              {end.isPending ? "Ending..." : "End now"}
            </button>
          </div>
        </>
      )}
    </DialogShell>
  );
}

export default function SuppressionsPage() {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState("");
  const [creating, setCreating] = useState(false);
  const [ending, setEnding] = useState<SuppressionDto | null>(null);

  // Default to the first project; recover if the chosen one disappears.
  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === projectId)) setProjectId(list[0]!.id);
  }, [list, projectId]);

  const sup = useSuppressions(projectId || null, projectId !== "");
  const items = sup.data?.suppressions ?? [];

  return (
    <div className="space-y-6">
      <PageHeader module="findings" title="Suppressions" trail={[{ label: "Findings", href: "/findings" }, { label: "Suppressions" }]} />
      <WhatIsThisPage>
        <p>
          A suppression tells the audit to treat a known finding as an accepted risk, so the same finding does not
          come back as new work every time. You can hide one finding, or one rule in some files.
        </p>
        <p className="mt-2">
          Every suppression needs a written reason, and a rule in some files always needs an end date. Suppressed
          findings are not deleted: they stay on record as accepted risk with your reason.
        </p>
      </WhatIsThisPage>

      {projects.isPending ? (
        <div role="status" aria-label="Loading projects" className="h-24 animate-pulse rounded-xl bg-findings-orange-50" />
      ) : projects.error ? (
        <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No project yet"
          description="Suppressions belong to a project. Create a project and run an audit first."
          action={
            <Link href="/projects/new" className={orangeBtn}>
              Create a project
            </Link>
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="sup-project" className="text-sm font-medium">
              Project
            </label>
            <select
              id="sup-project"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              {list.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => setCreating(true)} disabled={projectId === ""} className={`${orangeBtn} disabled:opacity-60`}>
              Hide a rule in some files
            </button>
          </div>

          {sup.isPending ? (
            <div role="status" aria-label="Loading suppressions" className="h-32 animate-pulse rounded-xl bg-findings-orange-50" />
          ) : sup.error ? (
            <ErrorNotice title="Could not load suppressions" error={sup.error} onRetry={() => void sup.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              title="No suppressions for this project"
              description="Nothing is being hidden. To hide one rule in some files, use the button above."
            />
          ) : (
            <SuppressionsTable suppressions={items} onEnd={setEnding} />
          )}
        </>
      )}

      {creating && projectId ? <SuppressionCreateDialog projectId={projectId} scope="rule_in_path" onClose={() => setCreating(false)} /> : null}
      {ending ? <EndDialog suppression={ending} onClose={() => setEnding(null)} /> : null}
    </div>
  );
}
