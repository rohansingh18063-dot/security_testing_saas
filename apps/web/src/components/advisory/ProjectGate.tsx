"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { ProjectPicker, useProjectSelection } from "./ProjectPicker";

/** Handles the projects loading, error and empty states, then renders the page body for one project. */
export function ProjectGate({ pickerId, children }: { pickerId: string; children: (projectId: string) => ReactNode }) {
  const { projects, list, projectId, setProjectId } = useProjectSelection();
  if (projects.isPending) {
    return <div role="status" aria-label="Loading projects" className="h-24 animate-pulse rounded-xl bg-slate-100" />;
  }
  if (projects.error) {
    return <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />;
  }
  if (list.length === 0) {
    return (
      <EmptyState
        title="No project yet"
        description="Create a project and upload a ZIP, then run an audit. This page has nothing to show before that."
        action={
          <Link
            href="/projects/new"
            className="inline-flex min-h-[44px] items-center rounded-lg bg-architecture-indigo-700 px-4 text-sm font-medium text-white hover:bg-architecture-indigo-900"
          >
            Create a project
          </Link>
        }
      />
    );
  }
  return (
    <div className="space-y-6">
      <ProjectPicker id={pickerId} list={list} value={projectId} onChange={setProjectId} />
      {projectId ? children(projectId) : null}
    </div>
  );
}
