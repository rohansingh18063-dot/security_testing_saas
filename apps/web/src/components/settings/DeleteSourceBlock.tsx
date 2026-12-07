"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useProjects } from "@/lib/projects-api";
import { deleteSourceNow } from "@/lib/settings-api";
import { useMutation } from "@tanstack/react-query";
import { inputCls } from "./SettingsFrame";
import { DELETION_STATUS_TEXT, matchesProjectName, normaliseDeletionStatus, type DeletionStatus } from "./deletion";

const dangerBtn =
  "inline-flex min-h-[44px] items-center justify-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

/** Owner-only danger block. The API re-checks the role and the exact name. */
export function DeleteSourceBlock({ canEdit }: { canEdit: boolean }) {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState("");
  const [typed, setTyped] = useState("");
  const [status, setStatus] = useState<DeletionStatus | null>(null);

  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === projectId)) setProjectId(list[0]!.id);
  }, [list, projectId]);

  const project = list.find((p) => p.id === projectId);
  const del = useMutation({
    mutationFn: (v: { id: string; name: string }) => deleteSourceNow(v.id, v.name),
    onSuccess: (res) => {
      setStatus(normaliseDeletionStatus(res?.status));
      setTyped("");
    },
  });

  const matches = !!project && matchesProjectName(typed, project.name);

  return (
    <section aria-labelledby="danger-title" className="space-y-3 rounded-xl border border-security-rose-200 bg-security-rose-50 p-4">
      <h2 id="danger-title" className="font-heading text-lg font-semibold text-security-rose-900">
        Delete source now
      </h2>
      <p className="text-sm text-security-rose-900">
        This permanently deletes the uploaded files and stored copies of one project&apos;s source code. It cannot be undone.
        Findings and reports already produced are kept. The project itself is not deleted.
      </p>

      {projects.isPending ? (
        <div role="status" aria-label="Loading projects" className="h-16 animate-pulse rounded-lg bg-white" />
      ) : projects.error ? (
        <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No project yet"
          description="There is no source to delete. Create a project and upload a ZIP first."
          action={<Link href="/projects/new" className="text-sm text-settings-cyan-700 underline">Create a project</Link>}
        />
      ) : !canEdit ? (
        <p role="note" className="text-sm text-security-rose-900">
          Only an owner of the organisation can delete source.
        </p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (project && matches) {
              setStatus(null);
              del.mutate({ id: project.id, name: project.name });
            }
          }}
        >
          <div className="space-y-1">
            <label htmlFor="del-project" className="text-sm font-medium">
              Project
            </label>
            <select
              id="del-project"
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setTyped("");
                setStatus(null);
              }}
              className={`${inputCls} max-w-md`}
            >
              {list.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="del-confirm" className="text-sm font-medium">
              Type the project name <code className="rounded bg-white px-1">{project?.name}</code> to confirm
            </label>
            <input
              id="del-confirm"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              className={`${inputCls} max-w-md`}
            />
          </div>
          <button type="submit" disabled={!matches || del.isPending} className={dangerBtn}>
            {del.isPending ? "Requesting..." : "Delete source now"}
          </button>
        </form>
      )}

      {del.error ? <ErrorNotice title="Could not start the deletion" error={del.error} /> : null}
      {status ? (
        <p
          role="status"
          className={`rounded-lg border bg-white p-3 text-sm ${status === "failed" ? "border-security-rose-700 text-security-rose-900" : "border-settings-cyan-200 text-settings-cyan-900"}`}
        >
          <span className="font-semibold capitalize">{status}.</span> {DELETION_STATUS_TEXT[status]} The request is recorded in the{" "}
          <Link href="/settings/audit-log" className="underline">
            audit log
          </Link>
          .
        </p>
      ) : null}
    </section>
  );
}
