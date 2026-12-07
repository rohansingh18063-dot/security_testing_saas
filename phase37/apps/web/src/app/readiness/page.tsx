"use client";

import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { MandatoryChecks } from "@/components/advisory/MandatoryChecks";
import { PdfDownloadButton } from "@/components/advisory/PdfDownloadButton";
import { ProjectGate } from "@/components/advisory/ProjectGate";
import { VerdictCard } from "@/components/advisory/VerdictCard";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useReadiness } from "@/lib/advisory/advisory-api";
import { useLatestAudit } from "@/lib/architecture-api";

function ReadinessForAudit({ auditId }: { auditId: string }) {
  const r = useReadiness(auditId);
  if (r.isPending) return <div role="status" aria-label="Loading readiness" className="h-32 animate-pulse rounded-xl bg-slate-100" />;
  // The API returns an error when this audit has no readiness result; its message is shown as is (no verdict).
  if (r.error) return <ErrorNotice title="Could not load readiness" error={r.error} onRetry={() => void r.refetch()} />;
  return (
    <div className="space-y-6">
      <VerdictCard readiness={r.data} />
      <p className="text-sm text-slate-600">
        Based on{" "}
        <Link href={`/audits/${auditId}`} className="text-reports-sky-700 underline">
          the latest finished audit
        </Link>
        .
      </p>
      <MandatoryChecks result={r.data.result} />
      <PdfDownloadButton auditId={auditId} />
    </div>
  );
}

function ReadinessBody({ projectId }: { projectId: string }) {
  const latest = useLatestAudit(projectId);
  if (latest.isPending) return <div role="status" aria-label="Loading audits" className="h-32 animate-pulse rounded-xl bg-slate-100" />;
  if (latest.error) return <ErrorNotice title="Could not load audits" error={latest.error} onRetry={() => void latest.refetch()} />;
  // No finished audit: nothing was evaluated, so no verdict is shown at all (not even "no blockers").
  if (!latest.data) {
    return (
      <EmptyState
        title="No readiness result yet"
        description="Readiness is worked out from a finished audit. Run an audit for this project first."
        action={
          <Link href="/audits/new" className="inline-flex min-h-[44px] items-center rounded-lg bg-architecture-indigo-700 px-4 text-sm font-medium text-white hover:bg-architecture-indigo-900">
            Start an audit
          </Link>
        }
      />
    );
  }
  return <ReadinessForAudit auditId={latest.data.id} />;
}

export default function ReadinessPage() {
  return (
    <div className="space-y-6">
      <PageHeader module="reports" title="Production readiness" trail={[{ label: "Production readiness" }]} />
      <WhatIsThisPage>
        <p>
          This page answers one question: did any must-pass check block going to production? A fixed policy lists the mandatory checks.
          If one failed, the answer is Not ready. If one was not checked, it counts against the answer too.
        </p>
        <p className="mt-2">
          Even when no blockers are found, that only covers what the checks look at. It is not a promise that your project is secure.
          The policy version is shown so you can see which rules were used.
        </p>
      </WhatIsThisPage>
      <ProjectGate pickerId="readiness-project">{(projectId) => <ReadinessBody projectId={projectId} />}</ProjectGate>
    </div>
  );
}
