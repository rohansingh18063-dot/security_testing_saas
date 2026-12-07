"use client";

// Replaces the Phase 1 placeholder at apps/web/src/app/performance/page.tsx (integrator: overwrite).
// Data: GET live/settings, GET live/targets, GET audits?projectId= and GET live-results/audits/:auditId (staged 5a/5b).
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { A11yLivePanel } from "@/components/live/A11yLivePanel";
import { AuditTargetPicker } from "@/components/live/AuditTargetPicker";
import { EstimatesPanel } from "@/components/live/EstimatesPanel";
import { GateBanners } from "@/components/live/GateBanners";
import { LighthousePanel } from "@/components/live/LighthousePanel";
import { LoadPanel } from "@/components/live/LoadPanel";
import { ZapPanel } from "@/components/live/ZapPanel";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { useLiveAuditList, useLiveResults, useLiveSettings, useLiveTargets } from "@/lib/live/api";
import { useProjects } from "@/lib/projects-api";

const h2 = "font-heading text-lg font-semibold";
const linkBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-performance-amber-700 px-4 text-sm font-medium text-white hover:bg-performance-amber-900 focus:outline-none focus:ring-2 focus:ring-performance-amber-700 focus:ring-offset-2";
const selectCls = "min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm";

export default function PerformancePage() {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState<string>("");
  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === projectId)) setProjectId(list[0]!.id);
  }, [list, projectId]);

  const audits = useLiveAuditList(projectId || null);
  const auditList = useMemo(
    () => [...(audits.data?.audits ?? [])].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [audits.data],
  );
  const [auditId, setAuditId] = useState<string>("");
  useEffect(() => {
    if (auditList.length > 0 && !auditList.some((a) => a.id === auditId)) setAuditId(auditList[0]!.id);
    if (auditList.length === 0 && auditId !== "") setAuditId("");
  }, [auditList, auditId]);

  const settings = useLiveSettings();
  const targets = useLiveTargets();
  const results = useLiveResults(auditId || null);
  const runs = results.data?.runs ?? [];

  return (
    <div className="space-y-6">
      <PageHeader module="performance" />
      <WhatIsThisPage>
        <p>
          This page shows live results for one audit and keeps two kinds of numbers apart. <strong>Measured</strong> results come from a real run against
          a running site, and always say which site, which environment and when. <strong>Estimates</strong> are modelled numbers, listed in their own
          section and never mixed in.
        </p>
        <p className="mt-2">
          Measured results need a live target that you have proved you own. Live scanning is switched off by default, so an empty measured section
          usually means no run has happened, not that everything is fine. The scanner runs from the platform&apos;s network, not from your visitors&apos;.
        </p>
      </WhatIsThisPage>

      <GateBanners settings={settings.data} targets={targets.data?.targets} linkToTargets />
      <p className="text-sm">
        <Link href="/live-targets" className="text-performance-amber-700 underline">
          Manage live targets, limits and the emergency stop
        </Link>
      </p>

      {projects.isPending ? (
        <div role="status" aria-label="Loading projects" className="h-24 animate-pulse rounded-xl bg-performance-amber-50" />
      ) : projects.error ? (
        <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />
      ) : list.length === 0 ? (
        <section className="space-y-3 rounded-xl border border-dashed border-slate-300 p-6 text-center">
          <h2 className="text-lg font-semibold">No project yet</h2>
          <p className="mx-auto max-w-md text-sm text-slate-600">Create a project and run an audit. Measured results also need a verified live target.</p>
          <Link href="/projects/new" className={linkBtn}>
            Create a project
          </Link>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="perf-project" className="block text-sm font-medium">
                Project
              </label>
              <select id="perf-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={selectCls}>
                {list.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            {auditList.length > 0 ? (
              <div>
                <label htmlFor="perf-audit" className="block text-sm font-medium">
                  Audit
                </label>
                <select id="perf-audit" value={auditId} onChange={(e) => setAuditId(e.target.value)} className={selectCls}>
                  {auditList.map((a) => (
                    <option key={a.id} value={a.id}>
                      {formatDateTime(a.createdAt)} ({a.status})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          {audits.isPending ? (
            <div role="status" aria-label="Loading audits" className="h-16 animate-pulse rounded-xl bg-performance-amber-50" />
          ) : audits.error ? (
            <ErrorNotice title="Could not load audits" error={audits.error} onRetry={() => void audits.refetch()} />
          ) : auditList.length === 0 ? (
            <section className="space-y-2 rounded-xl border border-dashed border-slate-300 p-6 text-center" data-testid="no-audits">
              <h2 className="text-lg font-semibold">No audit for this project yet</h2>
              <p className="mx-auto max-w-md text-sm text-slate-600">Live results belong to an audit. Run an audit first.</p>
            </section>
          ) : (
            <>
              {targets.data ? <AuditTargetPicker key={auditId} auditId={auditId} targets={targets.data.targets} /> : null}

              {results.isPending ? (
                <div role="status" aria-label="Loading results" className="h-32 animate-pulse rounded-xl bg-performance-amber-50" />
              ) : results.error ? (
                <ErrorNotice title="Could not load live results" error={results.error} onRetry={() => void results.refetch()} />
              ) : (
                <div className="space-y-8">
                  {results.data.featureEnabled === false ? (
                    <p className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-4 text-sm text-performance-amber-900" data-testid="results-feature-off">
                      Live scanning is switched off on this platform, so there are no live results. That is not a pass.
                    </p>
                  ) : runs.length === 0 ? (
                    <p className="text-sm text-slate-700" data-testid="results-none">
                      No live run is recorded for this audit. No run is not the same as passed.
                    </p>
                  ) : null}

                  <section aria-labelledby="meas-title" className="space-y-6">
                    <h2 id="meas-title" className={h2}>
                      Measured on a running site
                    </h2>
                    <div className="space-y-2">
                      <h3 className="font-semibold">Page speed (Lighthouse)</h3>
                      <LighthousePanel runs={runs} />
                    </div>
                    <div className="space-y-2">
                      <h3 className="font-semibold">Load test (k6)</h3>
                      <LoadPanel runs={runs} />
                    </div>
                    <div className="space-y-2">
                      <h3 className="font-semibold">Passive security baseline (ZAP)</h3>
                      <ZapPanel runs={runs} />
                    </div>
                    <div className="space-y-2">
                      <h3 className="font-semibold">Accessibility on live pages</h3>
                      <A11yLivePanel runs={runs} />
                    </div>
                  </section>

                  <section aria-labelledby="est-title" className="space-y-2">
                    <h2 id="est-title" className={h2}>
                      Estimates (modelled, not measured)
                    </h2>
                    <EstimatesPanel runs={runs} />
                  </section>

                  <p className="text-xs text-slate-600">
                    This page shows live runs only. Checks that read your source code appear in the audit&apos;s module results and{" "}
                    <Link href="/findings" className="text-performance-amber-700 underline">
                      findings
                    </Link>
                    , not here.
                  </p>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
