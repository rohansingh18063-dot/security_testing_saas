"use client";

import { useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { GateStatus } from "@/components/sandbox/GateStatus";
import { OwnerActions } from "@/components/sandbox/OwnerActions";
import { RunList } from "@/components/sandbox/RunList";
import { useProjects } from "@/lib/projects-api";
import { useSandboxGate, useViewer } from "@/lib/remediation/api";
import { useSandboxRuns } from "@/lib/sandbox/api";

export default function SandboxPage() {
  const gate = useSandboxGate();
  const viewer = useViewer();
  const projects = useProjects();
  const [projectId, setProjectId] = useState("");
  const runs = useSandboxRuns(projectId || null);
  const list = runs.data ?? [];
  return (
    <div className="space-y-6">
      <PageHeader module="sandbox" title="Test sandbox (Mode B)" trail={[{ label: "Test sandbox (Mode B)" }]} />
      <WhatIsThisPage>
        <p>
          Mode B can install, build and run your project&apos;s own tests inside an isolated sandbox, so the test audit can report real test results instead of only static checks. It is
          off by default and is NOT approved yet: an independent security test of the sandbox (gate G4) has not passed.
        </p>
        <p className="mt-2">
          No customer code runs unless all four gates below are met. When nothing ran, the result is &quot;not assessed&quot;, never a pass.
        </p>
      </WhatIsThisPage>

      {gate.isPending ? <div role="status" aria-label="Loading gate status" className="h-32 animate-pulse rounded-xl bg-slate-100" /> : <GateStatus gate={gate.data} />}

      <section aria-labelledby="sb-choices" className="space-y-2 rounded-xl border border-slate-200 p-4">
        <h2 id="sb-choices" className="font-heading text-lg font-semibold">Your organisation&apos;s choices</h2>
        <OwnerActions gate={gate.data} isOwner={viewer?.role === "owner"} />
      </section>

      <section aria-labelledby="sb-runs" className="space-y-3">
        <h2 id="sb-runs" className="font-heading text-lg font-semibold">Sandbox runs</h2>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="sb-project" className="text-sm font-medium">Project</label>
          <select id="sb-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm">
            <option value="">All projects</option>
            {(projects.data?.projects ?? []).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        {runs.isPending ? (
          <div role="status" aria-label="Loading runs" className="h-24 animate-pulse rounded-xl bg-slate-100" />
        ) : runs.error ? (
          <ErrorNotice title="Could not load sandbox runs" error={runs.error} onRetry={() => void runs.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState title="No sandbox runs" description="Nothing has run in the sandbox. That is the expected state while Mode B is off. Tests are not assessed." />
        ) : (
          <RunList runs={list} />
        )}
      </section>
    </div>
  );
}
