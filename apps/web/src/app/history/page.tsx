"use client";

import { AUDIT_STATUSES, type AuditProfile, type AuditStatus } from "@audit/shared";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { auditStatusLabel } from "@/components/audit/AuditStatusChip";
import AuditTimeline from "@/components/history/AuditTimeline";
import { filterAudits, groupByProject } from "@/components/history/history-helpers";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { AUDITS_QUERY_KEY, listAudits } from "@/lib/audits-api";

const PROFILES: AuditProfile[] = ["quick", "standard", "deep", "custom"];

function HistoryContent() {
  // The project page's Audits tab links here with ?projectId=.
  const initialProject = useSearchParams()?.get("projectId") ?? "all";
  const [projectFilter, setProjectFilter] = useState<string>(initialProject);
  const [profileFilter, setProfileFilter] = useState<AuditProfile | "all">("all");
  const [statusFilter, setStatusFilter] = useState<AuditStatus | "all">("all");

  const audits = useQuery({
    queryKey: [...AUDITS_QUERY_KEY, "list"],
    queryFn: ({ signal }) => listAudits(undefined, signal),
    // Keep running audits fresh without a stream on the list page.
    refetchInterval: (q) =>
      q.state.data?.audits.some((a) => a.status === "queued" || a.status === "running") ? 5000 : false,
  });

  const all = useMemo(() => audits.data?.audits ?? [], [audits.data]);
  const projects = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of all) map.set(a.projectId, a.projectName);
    return [...map.entries()].sort((x, y) => x[1].localeCompare(y[1]));
  }, [all]);

  const visible = useMemo(
    () => filterAudits(all, { projectId: projectFilter, profile: profileFilter, status: statusFilter }),
    [all, projectFilter, profileFilter, statusFilter],
  );
  const groups = useMemo(() => groupByProject(visible), [visible]);

  const chip = (active: boolean) =>
    `min-h-[44px] rounded-full border px-3 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-audits-violet-700 ${
      active
        ? "border-audits-violet-700 bg-audits-violet-100 text-audits-violet-900"
        : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
    }`;

  return (
    <div className="space-y-6">
      <PageHeader module="history" />
      <WhatIsThisPage>
        <p>
          Audit History lists past audits per project, newest first, with how much of each was actually
          checked. The chips show how many modules were assessed and how many were not. Use Compare to see
          which findings are new, resolved or came back between two audits of the same project.
        </p>
      </WhatIsThisPage>

      <p>
        <Link
          href="/history/compare"
          className="inline-flex min-h-[44px] items-center rounded-lg border border-audits-violet-700 px-4 text-sm font-medium text-audits-violet-900 hover:bg-audits-violet-50"
        >
          Compare two audits
        </Link>
      </p>

      {audits.isPending ? (
        <div role="status" aria-label="Loading audits" className="h-24 animate-pulse rounded-xl bg-audits-violet-50" />
      ) : audits.error ? (
        <ErrorNotice title="Could not load audit history" error={audits.error} onRetry={() => void audits.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState
          title="No audits yet"
          description="Start an audit from a project with an accepted ZIP. It will appear here."
          action={
            <Link
              href="/audits/new"
              className="inline-flex min-h-[44px] items-center rounded-lg bg-audits-violet-700 px-4 text-sm font-medium text-white hover:bg-audits-violet-900"
            >
              Start an audit
            </Link>
          }
        />
      ) : (
        <>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="project-filter" className="text-sm font-medium">
                Project
              </label>
              <select
                id="project-filter"
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="all">All projects</option>
                {projects.map(([pid, name]) => (
                  <option key={pid} value={pid}>
                    {name}
                  </option>
                ))}
              </select>
              <label htmlFor="profile-filter" className="text-sm font-medium">
                Profile
              </label>
              <select
                id="profile-filter"
                value={profileFilter}
                onChange={(e) => setProfileFilter(e.target.value as AuditProfile | "all")}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm capitalize"
              >
                <option value="all">All profiles</option>
                {PROFILES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-xs text-slate-600">
              There is no branch filter: audits come from uploaded ZIPs, which have no branch.
            </p>
            <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={statusFilter === "all"} onClick={() => setStatusFilter("all")} className={chip(statusFilter === "all")}>
                All statuses
              </button>
              {AUDIT_STATUSES.map((s) => (
                <button key={s} type="button" aria-pressed={statusFilter === s} onClick={() => setStatusFilter(s)} className={chip(statusFilter === s)}>
                  {auditStatusLabel(s)}
                </button>
              ))}
            </div>
          </div>

          {groups.length === 0 ? (
            <p className="text-sm text-slate-600">No audits match these filters.</p>
          ) : (
            <AuditTimeline groups={groups} allAudits={all} />
          )}
        </>
      )}
    </div>
  );
}

export default function HistoryPage() {
  // useSearchParams needs a Suspense boundary in the Next 15 app router.
  return (
    <Suspense fallback={<div role="status" aria-label="Loading" className="h-24 animate-pulse rounded-xl bg-audits-violet-50" />}>
      <HistoryContent />
    </Suspense>
  );
}
