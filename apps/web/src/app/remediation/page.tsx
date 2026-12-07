"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { GateBanners } from "@/components/remediation/GateBanners";
import { PipelineBoard } from "@/components/remediation/PipelineBoard";
import { ProposePanel } from "@/components/remediation/ProposePanel";
import { useProjects } from "@/lib/projects-api";
import { usePatches, useRemediationStatus, useSandboxGate } from "@/lib/remediation/api";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Board() {
  const params = useSearchParams();
  const raw = params.get("findingId");
  const findingId = raw && UUID_RE.test(raw) ? raw : null;
  const projects = useProjects();
  const [projectId, setProjectId] = useState<string>("");
  const patches = usePatches({ projectId: projectId || null, findingId });
  const status = useRemediationStatus();
  const gate = useSandboxGate();
  const list = patches.data?.patches ?? [];

  return (
    <div className="space-y-6">
      <PageHeader module="fixes" trail={[{ label: "AI Fix Center" }]} />
      <WhatIsThisPage>
        <p>
          The AI Fix Center shows proposed fixes for problems found in your audits. Some come from ready-made templates, some are written by AI and are labelled
          AI-generated. Each fix is a change you can read line by line. Nothing changes in your code unless a person approves it.
        </p>
        <p className="mt-2">
          A fix is only called verified when a re-scan and passing tests, with evidence, confirm the original problem is gone and no new problem appeared. Until then it is
          not verified.
        </p>
      </WhatIsThisPage>

      <p className="text-sm">
        <Link href="/remediation/settings" className="text-fixes-emerald-700 underline">
          Fix settings
        </Link>
      </p>

      {status.isPending || gate.isPending ? null : <GateBanners status={status.data} sandbox={gate.data} />}

      {findingId ? <ProposePanel findingId={findingId} status={status.data} /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="fix-project" className="text-sm font-medium">
          Project
        </label>
        <select
          id="fix-project"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
        >
          <option value="">All projects</option>
          {(projects.data?.projects ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {findingId ? (
          <Link href="/remediation" className="text-sm text-fixes-emerald-700 underline">
            Show fixes for all findings
          </Link>
        ) : null}
      </div>

      {patches.isPending ? (
        <div role="status" aria-label="Loading fixes" className="h-32 animate-pulse rounded-xl bg-fixes-emerald-50" />
      ) : patches.error ? (
        <ErrorNotice title="Could not load fixes" error={patches.error} onRetry={() => void patches.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No fixes yet"
          description="Open a finding and choose to suggest a fix. An empty page does not mean your project has no problems."
          action={
            <Link
              href="/findings"
              className="inline-flex min-h-[44px] items-center rounded-lg bg-fixes-emerald-700 px-4 text-sm font-medium text-white hover:bg-fixes-emerald-900 focus:outline-none focus:ring-2 focus:ring-fixes-emerald-700 focus:ring-offset-2"
            >
              See findings
            </Link>
          }
        />
      ) : (
        <PipelineBoard patches={list} />
      )}
    </div>
  );
}

export default function RemediationPage() {
  return (
    <Suspense fallback={<div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-xl bg-fixes-emerald-50" />}>
      <Board />
    </Suspense>
  );
}
