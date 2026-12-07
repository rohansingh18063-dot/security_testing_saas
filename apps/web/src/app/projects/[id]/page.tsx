"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import StackCard from "@/components/audit/StackCard";
import ProjectScoreTiles from "@/components/history/ProjectScoreTiles";
import ProjectTabs from "@/components/history/ProjectTabs";
import { getDetection } from "@/lib/audit-plan-api";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { CopyButton } from "@/components/projects/CopyButton";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { UploadStatusChip } from "@/components/projects/UploadStatusChip";
import { formatBytes, formatDateTime, formatShortHash } from "@/components/projects/format";
import { SyncPanel } from "@/components/github/SyncPanel";
import { SnapshotDiffSummary } from "@/components/suppressions/SnapshotDiffSummary";
import { RejectionCard } from "@/components/upload/RejectionCard";
import UploadPanel from "@/components/upload/UploadPanel";
import { ApiError } from "@/lib/api-client";
import { PROJECTS_QUERY_KEY, projectQueryKey, uploadsQueryKey, useProject, useUploads } from "@/lib/projects-api";

type RejectionCodeProp = Parameters<typeof RejectionCard>[0]["code"];

/** Detected stack for the project's latest snapshot (null result renders the pending state). */
function SnapshotStack({ projectId }: { projectId: string }) {
  const detection = useQuery({
    queryKey: ["projects", projectId, "detection"],
    queryFn: () => getDetection(projectId),
  });
  return <StackCard detection={detection.data?.detection ?? null} />;
}

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const qc = useQueryClient();
  const project = useProject(id);
  const uploads = useUploads(id);

  // Called by UploadPanel once an upload is accepted: refresh everything that shows it.
  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: projectQueryKey(id) });
    void qc.invalidateQueries({ queryKey: uploadsQueryKey(id) });
    void qc.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
  };

  if (project.isPending) {
    return (
      <div className="space-y-6">
        <PageHeader module="projects" title="Project" trail={[{ label: "Projects", href: "/projects" }, { label: "Loading" }]} />
        <div role="status" aria-label="Loading project" className="space-y-3">
          <div className="h-8 w-1/2 animate-pulse rounded bg-projects-teal-50" />
          <div className="h-32 animate-pulse rounded-xl bg-projects-teal-50" />
        </div>
      </div>
    );
  }

  if (project.error) {
    const notFound = project.error instanceof ApiError && project.error.status === 404;
    return (
      <div className="space-y-6">
        <PageHeader module="projects" title="Project" trail={[{ label: "Projects", href: "/projects" }, { label: "Not available" }]} />
        <ErrorNotice
          title={notFound ? "Project not found" : "Could not load this project"}
          error={project.error}
          onRetry={notFound ? undefined : () => void project.refetch()}
        />
      </div>
    );
  }

  const p = project.data;
  const snap = p.snapshot;

  return (
    <div className="space-y-6">
      <PageHeader module="projects" title={p.name} trail={[{ label: "Projects", href: "/projects" }, { label: p.name }]} />
      <ProjectTabs projectId={id} active="summary" />
      {p.description ? <p className="max-w-2xl text-sm text-slate-700">{p.description}</p> : null}
      <ProjectScoreTiles projectId={id} />
      <WhatIsThisPage>
        <p>
          Upload a ZIP of your code here. Accepted means the ZIP passed our safety checks; it has not
          been audited yet. If a ZIP is rejected, the reason and how to fix it are shown below.
        </p>
      </WhatIsThisPage>

      {snap ? (
        <section aria-labelledby="snapshot-title" className="rounded-xl border border-projects-teal-200 bg-projects-teal-50 p-4">
          <h2 id="snapshot-title" className="font-heading text-lg font-semibold text-projects-teal-900">
            Latest accepted snapshot
          </h2>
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
              <dd className="flex items-center gap-2 text-base font-medium">
                <code title={snap.contentHash}>{formatShortHash(snap.contentHash)}</code>
                <CopyButton value={snap.contentHash} label="Copy full content hash" />
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-projects-teal-900">Taken {formatDateTime(snap.createdAt)}</p>
        </section>
      ) : null}

      {snap ? <SnapshotDiffSummary projectId={id} headSnapshotId={snap.id} /> : null}

      {snap ? <SnapshotStack projectId={id} /> : null}

      {/* Renders nothing for ZIP projects. ProjectDto has no branch/commit/autoSync yet, so the panel gets null/false. */}
      <SyncPanel projectId={id} sourceType={p.sourceType} branch={null} pinnedCommitSha={null} autoSync={false} />

      <section aria-labelledby="upload-title" className="space-y-3">
        <h2 id="upload-title" className="font-heading text-lg font-semibold">
          Upload a ZIP
        </h2>
        <UploadPanel projectId={id} onAccepted={refreshAll} />
        <div className="flex flex-wrap items-center gap-3">
          {snap ? (
            <Link
              href={`/audits/new?projectId=${encodeURIComponent(id)}`}
              className="inline-flex min-h-[44px] items-center rounded-lg bg-audits-violet-700 px-4 text-sm font-medium text-white hover:bg-audits-violet-900"
            >
              Start audit
            </Link>
          ) : (
            <>
              <button
                type="button"
                disabled
                aria-disabled="true"
                aria-describedby="start-audit-hint"
                className="min-h-[44px] cursor-not-allowed rounded-lg border border-slate-300 bg-slate-100 px-4 text-sm font-medium text-slate-600"
              >
                Start audit
              </button>
              <span id="start-audit-hint" className="text-sm text-slate-600">
                Upload a ZIP that passes our checks first; an audit needs an accepted snapshot.
              </span>
            </>
          )}
        </div>
      </section>

      <section aria-labelledby="history-title" className="space-y-3">
        <h2 id="history-title" className="font-heading text-lg font-semibold">
          Upload history
        </h2>
        {uploads.isPending ? (
          <div role="status" aria-label="Loading uploads" className="h-16 animate-pulse rounded-lg bg-projects-teal-50" />
        ) : uploads.error ? (
          <ErrorNotice title="Could not load upload history" error={uploads.error} onRetry={() => void uploads.refetch()} />
        ) : uploads.data.uploads.length === 0 ? (
          <p className="text-sm text-slate-600">No uploads yet. Upload a ZIP above to get started.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-projects-teal-200">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-projects-teal-50 text-projects-teal-900">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">File</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Size</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Uploaded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {uploads.data.uploads.map((u) => (
                  <tr key={u.id} className="align-top">
                    <td className="break-all px-4 py-3">{u.originalFilename}</td>
                    <td className="whitespace-nowrap px-4 py-3">{formatBytes(u.sizeBytes)}</td>
                    <td className="px-4 py-3">
                      <div className="space-y-2">
                        <UploadStatusChip status={u.status} />
                        {u.status === "rejected" && u.rejectionCode ? (
                          <RejectionCard
                            code={u.rejectionCode as RejectionCodeProp}
                            detail={u.rejectionDetail ?? undefined}
                          />
                        ) : null}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{formatDateTime(u.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
