"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { useLatestAudit } from "@/lib/architecture-api";
import { useProjects } from "@/lib/projects-api";

const linkBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-architecture-indigo-700 px-4 text-sm font-medium text-white hover:bg-architecture-indigo-900 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700 focus:ring-offset-2";

export interface AuditSourceContext {
  auditId: string;
  projectId: string;
  projectName: string;
  auditStatus: string;
}

/**
 * Project picker plus "latest finished audit" lookup shared by the Architecture and Code quality pages.
 * Renders the honest states itself (loading, error, no project, no finished audit); the render prop only runs
 * when a real finished audit exists.
 */
export function AuditSource({ children, what }: { children: (ctx: AuditSourceContext) => ReactNode; what: string }) {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState("");

  // Default to the first project; recover if the chosen one disappears.
  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === projectId)) setProjectId(list[0]!.id);
  }, [list, projectId]);

  const latest = useLatestAudit(projectId);
  const project = list.find((p) => p.id === projectId);

  if (projects.isPending) {
    return <div role="status" aria-label="Loading projects" className="h-24 animate-pulse rounded-xl bg-architecture-indigo-50" />;
  }
  if (projects.error) {
    return <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />;
  }
  if (list.length === 0) {
    return (
      <EmptyState
        title="No project yet"
        description={`Create a project and upload your code, then run an audit that includes ${what}.`}
        action={<Link href="/projects/new" className={linkBtn}>Create a project</Link>}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="arch-project" className="text-sm font-medium">
          Project
        </label>
        <select
          id="arch-project"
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
      </div>

      {latest.isPending ? (
        <div role="status" aria-label="Looking for the latest audit" className="h-24 animate-pulse rounded-xl bg-architecture-indigo-50" />
      ) : latest.error ? (
        <ErrorNotice title="Could not load audits" error={latest.error} onRetry={() => void latest.refetch()} />
      ) : latest.data === null || latest.data === undefined ? (
        <EmptyState
          title="No finished audit yet"
          description={`Nothing is shown because no audit of this project has finished. Start an audit that includes ${what}.`}
          action={<Link href="/audits/new" className={linkBtn}>Start an audit</Link>}
        />
      ) : (
        <>
          <p className="text-sm text-slate-600">
            Showing the latest finished audit
            {latest.data.finishedAt ? `, finished ${formatDateTime(latest.data.finishedAt)}` : ""}.{" "}
            <Link href={`/audits/${latest.data.id}`} className="text-architecture-indigo-700 underline">
              View audit
            </Link>
          </p>
          {children({
            auditId: latest.data.id,
            projectId,
            projectName: project?.name ?? "",
            auditStatus: latest.data.status,
          })}
        </>
      )}
    </div>
  );
}
