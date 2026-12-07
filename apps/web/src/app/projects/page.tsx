"use client";

import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { UploadStatusChip } from "@/components/projects/UploadStatusChip";
import { formatDateTime } from "@/components/projects/format";
import { useProjects } from "@/lib/projects-api";

const newBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-projects-teal-700 px-4 text-sm font-medium text-white hover:bg-projects-teal-900 focus:outline-none focus:ring-2 focus:ring-projects-teal-700 focus:ring-offset-2";

export default function ProjectsPage() {
  const { data, isPending, error, refetch } = useProjects();
  const projects = data?.projects ?? [];

  return (
    <div className="space-y-6">
      <PageHeader module="projects" />
      <WhatIsThisPage>
        <p>
          Projects are the codebases you audit. Upload a ZIP of your code to a project; we check it for
          safety and keep a snapshot. Accepted means the ZIP passed our safety checks. It has not been
          audited yet.
        </p>
      </WhatIsThisPage>

      <div className="flex justify-end">
        <Link href="/projects/new" className={newBtn}>
          New project
        </Link>
      </div>

      {isPending ? (
        <div role="status" aria-label="Loading projects" className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-lg bg-projects-teal-50" />
          ))}
        </div>
      ) : error ? (
        <ErrorNotice title="Could not load projects" error={error} onRetry={() => void refetch()} />
      ) : projects.length === 0 ? (
        <EmptyState
          title="No projects yet"
          description="Create one and upload a ZIP."
          action={
            <Link href="/projects/new" className={newBtn}>
              New project
            </Link>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-projects-teal-200">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-projects-teal-50 text-projects-teal-900">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">Name</th>
                <th scope="col" className="px-4 py-3 font-semibold">Source</th>
                <th scope="col" className="px-4 py-3 font-semibold">Last upload</th>
                <th scope="col" className="px-4 py-3 font-semibold">Files in snapshot</th>
                <th scope="col" className="px-4 py-3 font-semibold">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {projects.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3">
                    <Link href={`/projects/${p.id}`} className="font-medium text-projects-teal-700 underline-offset-2 hover:underline">
                      {p.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3">{p.sourceType === "zip" ? "ZIP upload" : "GitHub"}</td>
                  <td className="px-4 py-3">
                    {p.latestUpload ? (
                      <UploadStatusChip status={p.latestUpload.status} />
                    ) : (
                      <span className="text-slate-600">No upload yet</span>
                    )}
                  </td>
                  <td className="px-4 py-3">{p.snapshot ? p.snapshot.fileCount.toLocaleString() : "None"}</td>
                  <td className="whitespace-nowrap px-4 py-3">{formatDateTime(p.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
