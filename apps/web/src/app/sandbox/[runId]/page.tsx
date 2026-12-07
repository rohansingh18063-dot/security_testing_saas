"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { RunDetail } from "@/components/sandbox/RunDetail";
import { useSandboxRun } from "@/lib/sandbox/api";

export default function SandboxRunPage() {
  const params = useParams<{ runId: string }>();
  const id = typeof params?.runId === "string" ? params.runId : "";
  const run = useSandboxRun(id);
  return (
    <div className="space-y-6">
      <PageHeader module="sandbox" title="Sandbox run" trail={[{ label: "Test sandbox (Mode B)", href: "/sandbox" }, { label: "Run" }]} />
      <WhatIsThisPage>
        <p>
          This is one run of your project&apos;s tests in the Mode B sandbox: how it ended, any limits it hit, the test results that were captured and the end of each step&apos;s output.
          If nothing ran or no results were captured it says &quot;not assessed&quot;.
        </p>
        <p className="mt-2">Test results are written by your project&apos;s own code, so they are what it reported, not an independent check. Output is shown as plain text only.</p>
      </WhatIsThisPage>
      {run.isPending ? (
        <div role="status" aria-label="Loading run" className="h-32 animate-pulse rounded-xl bg-slate-100" />
      ) : run.error || !run.data ? (
        <ErrorNotice title="Could not load this run" error={run.error} onRetry={() => void run.refetch()} />
      ) : (
        <RunDetail run={run.data} />
      )}
    </div>
  );
}
