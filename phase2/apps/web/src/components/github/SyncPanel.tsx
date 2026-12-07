"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { setAutoSync, syncProject } from "@/lib/github-api";
import { PROJECTS_QUERY_KEY, projectQueryKey } from "@/lib/projects-api";
import { pinnedLabel } from "./helpers";

/**
 * Sync controls for a project whose source is GitHub (teal projects theme).
 * To be placed on the project page by the integrator; it renders nothing for
 * ZIP projects. The project DTO does not yet carry the commit, branch or
 * auto-sync flag, so the page passes them in (see integration/a6-web-github.md).
 */
export function SyncPanel({
  projectId,
  sourceType,
  branch,
  pinnedCommitSha,
  autoSync,
}: {
  projectId: string;
  sourceType: "zip" | "github";
  /** Branch of the current snapshot, or null before the first sync. */
  branch: string | null;
  /** Full 40-hex commit of the current snapshot, or null before the first sync. */
  pinnedCommitSha: string | null;
  autoSync: boolean;
}) {
  const qc = useQueryClient();
  const [queued, setQueued] = useState(false);
  // Optimistic copy of the switch; falls back to the prop when the save fails.
  const [autoOn, setAutoOn] = useState(autoSync);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: projectQueryKey(projectId) });
    void qc.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
  };

  const sync = useMutation({
    // No commitSha: the server resolves the branch to its newest commit and pins it.
    mutationFn: () => syncProject(projectId, branch ? { branch } : {}),
    onSuccess: () => {
      setQueued(true);
      refresh();
    },
  });

  const toggle = useMutation({
    mutationFn: (next: boolean) => setAutoSync(projectId, next),
    onMutate: (next) => setAutoOn(next),
    onError: () => setAutoOn(autoSync),
    onSuccess: refresh,
  });

  if (sourceType !== "github") return null;

  return (
    <section
      aria-labelledby="sync-title"
      className="space-y-4 rounded-xl border border-projects-teal-200 bg-projects-teal-50 p-4 text-projects-teal-900"
    >
      <h2 id="sync-title" className="text-lg font-semibold">
        GitHub sync
      </h2>

      <div>
        {pinnedCommitSha ? (
          <p className="text-sm">
            <span className="font-medium">{pinnedLabel(pinnedCommitSha, branch)}</span>. Audits of this project read
            exactly that commit, even if the branch has moved on since.
          </p>
        ) : (
          <p className="text-sm">
            Not synced yet. No code has been downloaded from GitHub for this project, so there is nothing to audit.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => {
            setQueued(false);
            sync.mutate();
          }}
          disabled={sync.isPending}
          className="min-h-[44px] rounded-lg bg-projects-teal-700 px-5 text-sm font-medium text-white hover:bg-projects-teal-900 focus:outline-none focus:ring-2 focus:ring-projects-teal-700 focus:ring-offset-2 disabled:opacity-60"
        >
          {sync.isPending ? "Starting..." : "Sync to the latest commit"}
        </button>
        <p className="text-xs">Pins the newest commit of the branch. It does not start an audit.</p>
      </div>

      {queued ? (
        <p role="status" className="text-sm">
          Sync started. The code is downloaded and safety-checked first; the pinned commit above updates when that
          finishes, which can take a few minutes.
        </p>
      ) : null}
      {sync.isError ? <ErrorNotice title="Could not start the sync" error={sync.error} /> : null}

      <div className="flex items-start gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={autoOn}
          aria-labelledby="auto-sync-label"
          disabled={toggle.isPending}
          onClick={() => toggle.mutate(!autoOn)}
          className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full border focus:outline-none focus:ring-2 focus:ring-projects-teal-700 focus:ring-offset-2 disabled:opacity-60 ${
            autoOn ? "border-projects-teal-700 bg-projects-teal-700" : "border-slate-400 bg-white"
          }`}
        >
          <span
            aria-hidden="true"
            className={`absolute top-0.5 h-5 w-5 rounded-full transition-all ${
              autoOn ? "left-6 bg-white" : "left-0.5 bg-slate-500"
            }`}
          />
        </button>
        <div>
          <p id="auto-sync-label" className="text-sm font-medium">
            Sync automatically when code is pushed: {autoOn ? "On" : "Off"}
          </p>
          <p className="text-xs">
            When on, a push on GitHub pins the new commit for you. It never starts an audit by itself.
          </p>
        </div>
      </div>
      {toggle.isError ? <ErrorNotice title="Could not change automatic sync" error={toggle.error} /> : null}
    </section>
  );
}
