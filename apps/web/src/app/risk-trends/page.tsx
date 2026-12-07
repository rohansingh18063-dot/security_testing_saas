"use client";

import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { RiskBars, RiskTable, rowTotal } from "@/components/overview/RiskBars";
import { TrendLine, TrendTable } from "@/components/overview/TrendLine";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useOverview } from "@/lib/overview-api";

type View = "chart" | "table";

function ViewToggle({ view, onChange, label }: { view: View; onChange: (v: View) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex overflow-hidden rounded-lg border border-overview-blue-200">
      {(["chart", "table"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => onChange(v)}
          className={`min-h-[44px] px-4 text-sm font-medium ${
            view === v ? "bg-overview-blue-700 text-white" : "bg-white text-overview-blue-900 hover:bg-overview-blue-50"
          }`}
        >
          {v === "chart" ? "Chart" : "Table"}
        </button>
      ))}
    </div>
  );
}

// Data: GET /v1/overview (riskDistribution, trend). Counts of open findings only.
export default function RiskTrendsPage() {
  const q = useOverview();
  const [riskView, setRiskView] = useState<View>("chart");
  const [trendView, setTrendView] = useState<View>("chart");

  return (
    <div className="space-y-6">
      <PageHeader module="overview" title="Risk and trends" trail={[{ label: "Risk and trends" }]} />
      <WhatIsThisPage>
        <p>
          The first chart counts open findings by severity. The pattern inside each bar shows how sure the scanner is:
          confirmed, likely or potential. The second chart shows how the number of open findings changed from audit to
          audit. Fewer findings can also mean fewer checks ran, so read it together with the{" "}
          <Link href="/coverage" className="underline">coverage page</Link>.
        </p>
      </WhatIsThisPage>

      {q.isPending ? (
        <div role="status" aria-label="Loading risk data" className="h-48 animate-pulse rounded-xl bg-overview-blue-50" />
      ) : q.error ? (
        <ErrorNotice title="Could not load risk data" error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.tiles.projects === 0 ? (
        <EmptyState
          title="Upload a ZIP to get started"
          description="Charts appear after your first audit finishes."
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
          <section aria-labelledby="risk-title" className="space-y-3 rounded-xl border border-overview-blue-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="risk-title" className="font-heading text-lg font-semibold">
                Open findings by severity and confidence
              </h2>
              <ViewToggle view={riskView} onChange={setRiskView} label="Risk distribution view" />
            </div>
            {q.data.riskDistribution.length === 0 || q.data.riskDistribution.every((r) => rowTotal(r) === 0) ? (
              <p className="text-sm text-slate-700">
                No open findings in the audits assessed so far. This is not a statement about checks that did not run.
              </p>
            ) : riskView === "chart" ? (
              <RiskBars rows={q.data.riskDistribution} />
            ) : (
              <RiskTable rows={q.data.riskDistribution} />
            )}
          </section>

          <section aria-labelledby="trend-title" className="space-y-3 rounded-xl border border-overview-blue-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="trend-title" className="font-heading text-lg font-semibold">
                Open findings over audits
              </h2>
              <ViewToggle view={trendView} onChange={setTrendView} label="Trend view" />
            </div>
            {q.data.trend.length === 0 ? (
              <p className="text-sm text-slate-700">No finished audits yet, so there is no trend to draw.</p>
            ) : trendView === "chart" ? (
              <TrendLine trend={q.data.trend} />
            ) : (
              <TrendTable trend={q.data.trend} />
            )}
          </section>
        </>
      )}
    </div>
  );
}
