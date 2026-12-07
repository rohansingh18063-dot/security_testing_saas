"use client";

import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { AttentionList } from "@/components/overview/AttentionList";
import { CoverageHealth } from "@/components/overview/CoverageHealth";
import { GoDeeper } from "@/components/overview/GoDeeper";
import { ModuleMatrix } from "@/components/overview/ModuleMatrix";
import { OutcomeLegend } from "@/components/overview/OutcomeLegend";
import { OverviewTiles } from "@/components/overview/OverviewTiles";
import { ReadinessCard } from "@/components/overview/ReadinessCard";
import { RecentAudits } from "@/components/overview/RecentAudits";
import { ScoreTiles } from "@/components/overview/ScoreTiles";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { AuditNarrativeCard } from "@/components/ai/AuditNarrativeCard";
import { useOverview } from "@/lib/overview-api";

// Every number here comes from GET /v1/overview (stored backend results).
// No sample data: with no projects the page shows an honest empty state.
export default function OverviewPage() {
  const q = useOverview();
  // Narrative only for the newest audit that actually finished (never for failed or cancelled ones).
  const latestFinishedAuditId =
    q.data?.recentAudits.find((a) => a.status === "completed" || a.status === "completed_partial")?.id ?? null;

  return (
    <div className="space-y-6">
      <PageHeader module="overview" trail={[]} />
      <WhatIsThisPage>
        <p>
          This page summarises your audits across all projects: open findings, how much of each audit was actually
          assessed, and recent scans. Scores are always shown with their coverage, and a check that was not run is
          never counted as passed. Numbers come from stored audit results, never sample data.
        </p>
      </WhatIsThisPage>

      {q.isPending ? (
        <div role="status" aria-label="Loading overview" className="space-y-3">
          <div className="h-24 animate-pulse rounded-xl bg-overview-blue-50" />
          <div className="h-40 animate-pulse rounded-xl bg-overview-blue-50" />
        </div>
      ) : q.error ? (
        <ErrorNotice title="Could not load the overview" error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.tiles.projects === 0 ? (
        <EmptyState
          title="Upload a ZIP to get started"
          description="Overview fills in once you run your first audit. Until then there is nothing to show."
          action={
            <Link
              href="/audits/new"
              className="inline-flex min-h-[44px] items-center rounded-lg bg-audits-violet-700 px-4 text-sm font-medium text-white hover:bg-audits-violet-900"
            >
              Start a new audit
            </Link>
          }
        />
      ) : (
        <>
          <OverviewTiles tiles={q.data.tiles} />
          <ReadinessCard scores={q.data.latestScores} />
          <ScoreTiles scores={q.data.latestScores} />
          {latestFinishedAuditId ? <AuditNarrativeCard auditId={latestFinishedAuditId} /> : null}
          <div className="grid gap-4 lg:grid-cols-2">
            <AttentionList items={q.data.attention} />
            <CoverageHealth health={q.data.coverageHealth} />
          </div>
          <RecentAudits audits={q.data.recentAudits} />
          <section aria-labelledby="matrix-title" className="space-y-3 rounded-xl border border-overview-blue-200 bg-white p-4">
            <h2 id="matrix-title" className="font-heading text-lg font-semibold">
              Module status by project
            </h2>
            <ModuleMatrix rows={q.data.moduleMatrix} />
            <OutcomeLegend />
          </section>
          <GoDeeper />
        </>
      )}
    </div>
  );
}
