"use client";

import Link from "next/link";
import { ErrorNotice } from "../../projects/ErrorNotice";
import { useSecurityDependencies } from "@/lib/security-api";
import { formatAge, summariseDeps } from "./format";

/** Honest hub summary for Dependencies: counts cover assessed projects only. */
export function DepsHubCard() {
  const q = useSecurityDependencies(null);

  return (
    <section aria-labelledby="hub-deps-title" className="space-y-3 rounded-xl border border-security-rose-200 bg-white p-4">
      <h2 id="hub-deps-title" className="font-heading text-lg font-semibold">
        Dependencies
      </h2>
      {q.isPending ? (
        <div role="status" aria-label="Loading dependencies summary" className="h-16 animate-pulse rounded-lg bg-security-rose-50" />
      ) : q.error ? (
        <ErrorNotice title="Could not load the dependencies summary" error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.projects.length === 0 ? (
        <p className="text-sm text-slate-700">No projects yet. Create a project and run an audit to check dependencies.</p>
      ) : (
        (() => {
          const s = summariseDeps(q.data.projects);
          return (
            <>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg bg-projects-teal-50 p-3">
                  <dt className="text-xs text-projects-teal-900">Projects with an assessed lockfile</dt>
                  <dd className="text-2xl font-semibold text-projects-teal-900">{s.assessedProjects}</dd>
                </div>
                <div className="rounded-lg bg-security-rose-50 p-3">
                  <dt className="text-xs text-security-rose-900">Known problems in assessed packages</dt>
                  <dd className="text-2xl font-semibold text-security-rose-900">{s.vulnerablePackages}</dd>
                </div>
                <div className="rounded-lg bg-performance-amber-50 p-3">
                  <dt className="text-xs text-performance-amber-900">Oldest vulnerability database used</dt>
                  <dd className="text-2xl font-semibold text-performance-amber-900">
                    {s.oldestDbAgeDays === null ? "Unknown" : formatAge(s.oldestDbAgeDays)}
                  </dd>
                </div>
              </dl>
              <p className="text-xs text-slate-600">
                Counts cover packages we could assess from lockfiles only. {s.projectsWithoutAudit} of {s.totalProjects}{" "}
                projects have no audit yet.
              </p>
            </>
          );
        })()
      )}
      <Link
        href="/security/dependencies"
        className="inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2"
      >
        Open Dependencies
      </Link>
    </section>
  );
}
