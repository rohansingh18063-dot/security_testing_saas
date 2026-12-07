"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { EmptyState } from "@/components/EmptyState";
import StackCard from "@/components/audit/StackCard";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatBytes, formatDateTime, formatShortHash } from "@/components/projects/format";
import { useDetection } from "@/lib/audit-plan-api";
import { useProjects } from "@/lib/projects-api";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "./WizardShell";
import { useWizard } from "./WizardProvider";

function DetectionPanel({ projectId }: { projectId: string }) {
  const detection = useDetection(projectId);
  if (detection.isPending) {
    return <div role="status" aria-label="Loading detected stack" className="h-24 animate-pulse rounded-xl bg-audits-violet-50" />;
  }
  if (detection.error) {
    return <ErrorNotice title="Could not load the detected stack" error={detection.error} onRetry={() => void detection.refetch()} />;
  }
  if (detection.data.detection === null) {
    return (
      <div role="status" className="rounded-xl border border-audits-violet-200 bg-audits-violet-50 p-4 text-sm text-audits-violet-900">
        <p className="font-semibold">Stack detection pending</p>
        <p className="mt-1">
          We are still working out which languages and tools this code uses. This page checks again every
          few seconds. You can continue now; the plan will say that applicability is not known yet.
        </p>
      </div>
    );
  }
  return <StackCard detection={detection.data.detection} />;
}

export function SourceStep() {
  const router = useRouter();
  const { state, selectSource, advance } = useWizard();
  const projects = useProjects();

  const list = projects.data?.projects;
  const selected = list?.find((p) => p.id === state.projectId) ?? null;

  // Keep the stored snapshot id in step with the latest accepted snapshot (a new upload may have landed).
  useEffect(() => {
    if (selected?.snapshot && selected.snapshot.id !== state.snapshotId) {
      selectSource(selected.id, selected.snapshot.id);
    }
  }, [selected, state.snapshotId, selectSource]);

  if (projects.isPending) {
    return <div role="status" aria-label="Loading projects" className="h-32 animate-pulse rounded-xl bg-audits-violet-50" />;
  }
  if (projects.error) {
    return <ErrorNotice title="Could not load your projects" error={projects.error} onRetry={() => void projects.refetch()} />;
  }
  if (!list || list.length === 0) {
    return (
      <EmptyState
        title="You have no projects yet"
        description="An audit runs on an uploaded ZIP of your code. Create a project and upload a ZIP first."
        action={
          <Link href="/projects/new" className={SECONDARY_BUTTON}>
            Create a project
          </Link>
        }
      />
    );
  }

  const snap = selected?.snapshot ?? null;
  const ready = !!snap && state.projectId === selected?.id && state.snapshotId === snap.id;

  return (
    <div className="space-y-6">
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-slate-900">Which project do you want to audit?</legend>
        <p className="text-sm text-slate-700">
          The audit runs on the latest accepted ZIP of the project. A project without an accepted ZIP cannot be audited yet.
        </p>
        <ul className="space-y-2">
          {list.map((p) => {
            const hasSnapshot = !!p.snapshot;
            const checked = state.projectId === p.id;
            return (
              <li key={p.id}>
                <label
                  className={`flex min-h-[44px] items-start gap-3 rounded-xl border p-3 ${
                    hasSnapshot ? "cursor-pointer" : "cursor-not-allowed bg-slate-50"
                  } ${checked ? "border-audits-violet-700 bg-audits-violet-50" : "border-slate-300"} focus-within:ring-2 focus-within:ring-audits-violet-700`}
                >
                  <input
                    type="radio"
                    name="project"
                    value={p.id}
                    checked={checked}
                    disabled={!hasSnapshot}
                    onChange={() => p.snapshot && selectSource(p.id, p.snapshot.id)}
                    className="mt-1 h-5 w-5 accent-audits-violet-700"
                  />
                  <span className="space-y-1 text-sm">
                    <span className="block font-semibold text-slate-900">{p.name}</span>
                    {hasSnapshot ? (
                      <span className="block text-slate-700">
                        Latest ZIP: {p.snapshot!.fileCount.toLocaleString()} files, {formatBytes(p.snapshot!.totalBytes)}
                      </span>
                    ) : (
                      <span className="block text-slate-700">
                        No accepted ZIP yet.{" "}
                        <Link href={`/projects/${encodeURIComponent(p.id)}`} className="font-medium text-projects-teal-700 underline">
                          Upload a ZIP on the project page
                        </Link>
                      </span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      {selected && snap ? (
        <div className="space-y-4">
          <section aria-labelledby="snap-title" className="rounded-xl border border-projects-teal-200 bg-projects-teal-50 p-4">
            <h3 id="snap-title" className="font-heading text-base font-semibold text-projects-teal-900">
              Code that will be audited
            </h3>
            <dl className="mt-3 grid gap-4 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-projects-teal-900">Files</dt>
                <dd className="text-base font-medium">{snap.fileCount.toLocaleString()}</dd>
              </div>
              <div>
                <dt className="text-xs text-projects-teal-900">Size</dt>
                <dd className="text-base font-medium">{formatBytes(snap.totalBytes)}</dd>
              </div>
              <div>
                <dt className="text-xs text-projects-teal-900">Content hash</dt>
                <dd className="text-base font-medium">
                  <code title={snap.contentHash}>{formatShortHash(snap.contentHash)}</code>
                </dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-projects-teal-900">Accepted {formatDateTime(snap.createdAt)}</p>
          </section>
          <section aria-labelledby="stack-title" className="space-y-2">
            <h3 id="stack-title" className="font-heading text-base font-semibold">
              Detected stack
            </h3>
            <DetectionPanel projectId={selected.id} />
          </section>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={PRIMARY_BUTTON}
          disabled={!ready}
          onClick={() => {
            advance(0);
            router.push("/audits/new/modules");
          }}
        >
          Continue to modules
        </button>
        {!ready ? <span className="text-sm text-slate-700">Choose a project with an accepted ZIP to continue.</span> : null}
      </div>
    </div>
  );
}
