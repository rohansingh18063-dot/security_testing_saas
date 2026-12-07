"use client";

import { useSnapshotDiff } from "@/lib/suppressions-api";
import { limitList, summariseDiff } from "./helpers";

function PathList({ title, paths }: { title: string; paths: string[] }) {
  if (paths.length === 0) return null;
  const { shown, hidden } = limitList(paths);
  return (
    <div>
      <h3 className="text-sm font-semibold">
        {title} ({paths.length})
      </h3>
      {/* Paths come from the uploaded project: rendered as plain text only. */}
      <ul className="mt-1 space-y-0.5 text-xs">
        {shown.map((p) => (
          <li key={p} className="break-all font-mono">
            {p}
          </li>
        ))}
      </ul>
      {hidden > 0 ? <p className="mt-1 text-xs text-slate-600">and {hidden} more.</p> : null}
    </div>
  );
}

/**
 * "12 files changed since the last upload" for the project page (teal Projects theme because it
 * sits on that page). `headSnapshotId` is the latest accepted snapshot; `baseSnapshotId` may be
 * null, in which case the API picks the upload before it. If no file list was recorded for either
 * upload the card says so: it never shows "no changes" for unknown.
 */
export function SnapshotDiffSummary({
  projectId,
  headSnapshotId,
  baseSnapshotId = null,
}: {
  projectId: string;
  headSnapshotId: string | null;
  baseSnapshotId?: string | null;
}) {
  const diff = useSnapshotDiff(projectId, baseSnapshotId, headSnapshotId);

  if (headSnapshotId === null) return null; // no accepted upload yet: the project page already says so

  return (
    <section aria-labelledby="snapshot-diff-title" className="space-y-2 rounded-xl border border-projects-teal-200 bg-projects-teal-50 p-4 text-projects-teal-900">
      <h2 id="snapshot-diff-title" className="font-heading text-lg font-semibold">
        Changes since the last upload
      </h2>
      {diff.isPending ? (
        <div role="status" aria-label="Comparing uploads" className="h-10 animate-pulse rounded-lg bg-projects-teal-100" />
      ) : diff.error ? (
        <p role="alert" className="text-sm">
          Could not compare the uploads. Reload the page to try again.
        </p>
      ) : (
        (() => {
          const view = summariseDiff(diff.data);
          return (
            <>
              <p className="font-semibold">{view.headline}</p>
              {view.detail ? <p className="text-sm">{view.detail}</p> : null}
              {diff.data.available && view.total > 0 ? (
                <details className="rounded-lg border border-projects-teal-200 bg-white p-3 text-slate-900">
                  <summary className="min-h-[44px] cursor-pointer text-sm font-medium">Show the files</summary>
                  <div className="mt-2 space-y-3">
                    <PathList title="Edited" paths={diff.data.changed} />
                    <PathList title="Added" paths={diff.data.added} />
                    <PathList title="Removed" paths={diff.data.removed} />
                  </div>
                </details>
              ) : null}
            </>
          );
        })()
      )}
    </section>
  );
}
