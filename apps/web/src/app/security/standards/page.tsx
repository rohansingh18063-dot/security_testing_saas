"use client";

import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { SecurityTabs } from "@/components/security/SecurityTabs";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { StandardsCategoryList } from "@/components/suppressions/StandardsCategoryList";
import { STANDARD_OPTIONS, STANDARDS_DISCLAIMER, summariseStandards, type StandardKey } from "@/components/suppressions/helpers";
import { useProjects } from "@/lib/projects-api";
import { useStandards } from "@/lib/suppressions-api";

const linkBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2";
const selectCls = "min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm";

export default function StandardsPage() {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [standard, setStandard] = useState<StandardKey>("owasp_top10_2021");
  const [projectId, setProjectId] = useState<string>(""); // "" = all projects

  const view = useStandards(standard, projectId || null);

  return (
    <div className="space-y-6">
      <PageHeader
        module="security"
        title="Standards view"
        trail={[{ label: "Security Center", href: "/security" }, { label: "Standards" }]}
      />
      <SecurityTabs current="standards" />
      <WhatIsThisPage>
        <p>
          Security standards such as the OWASP Top 10 are lists of common kinds of problems. This page sorts
          your findings under those lists, and shows which categories our checks look at and which they do not.
        </p>
        <p className="mt-2">
          It is a map of what was looked at, not a certificate. It never says a project meets a standard.
        </p>
      </WhatIsThisPage>

      {/* Disclaimer is part of the page itself, not behind a click, and is shown in every state. */}
      <section aria-label="Important note" className="rounded-xl border border-security-rose-200 bg-security-rose-50 p-4 text-sm text-security-rose-900">
        <p className="font-semibold">This is not a compliance statement</p>
        <p className="mt-1">{STANDARDS_DISCLAIMER}</p>
      </section>

      <div className="flex flex-wrap items-center gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="standard" className="text-sm font-medium">
            Standard
          </label>
          <select id="standard" value={standard} onChange={(e) => setStandard(e.target.value as StandardKey)} className={selectCls}>
            {STANDARD_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="standards-project" className="text-sm font-medium">
            Project
          </label>
          <select id="standards-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={selectCls}>
            <option value="">All projects</option>
            {list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {projects.error ? <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} /> : null}

      {view.isPending ? (
        <div role="status" aria-label="Loading standards view" className="h-32 animate-pulse rounded-xl bg-security-rose-50" />
      ) : view.error ? (
        <ErrorNotice title="Could not load the standards view" error={view.error} onRetry={() => void view.refetch()} />
      ) : view.data.asOf === null ? (
        // No finished audit: every category would be "not assessed" by construction, so say that instead of a wall of chips.
        <EmptyState
          title="Run an audit to see this view"
          description="No finished audit exists yet, so nothing has been assessed against this standard."
          action={
            <Link href="/audits/new" className={linkBtn}>
              Start an audit
            </Link>
          }
        />
      ) : (
        <section aria-labelledby="standards-result" className="space-y-3">
          <h2 id="standards-result" className="font-heading text-lg font-semibold">
            {STANDARD_OPTIONS.find((o) => o.key === standard)?.label}
          </h2>
          <p className="text-sm text-slate-700">
            Based on the latest finished audits, last finished {formatDateTime(view.data.asOf)}. {summariseStandards(view.data.categories)}
          </p>
          <StandardsCategoryList categories={view.data.categories} />
          {view.data.disclaimer ? <p className="text-xs text-slate-600">{view.data.disclaimer}</p> : null}
        </section>
      )}
    </div>
  );
}
