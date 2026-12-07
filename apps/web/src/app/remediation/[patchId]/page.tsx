"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { DiffViewer } from "@/components/remediation/DiffViewer";
import { GateBanners } from "@/components/remediation/GateBanners";
import { PatchActions } from "@/components/remediation/PatchActions";
import { PatchHistory } from "@/components/remediation/PatchHistory";
import { PullRequestPanel } from "@/components/remediation/PullRequestPanel";
import { ValidationChecks, VerificationPanel } from "@/components/remediation/VerificationPanel";
import { AiGeneratedLabel, VerificationBadge } from "@/components/remediation/VerificationBadge";
import { usePatch, usePatchEvents, usePullRequest, useRemediationStatus, useSandboxGate, useViewer } from "@/lib/remediation/api";
import { splitDiffByFile } from "@/lib/remediation/diff-split";
import { STATE_LABEL } from "@/lib/remediation/guards";

const h2 = "font-heading text-lg font-semibold";

export default function PatchDetailPage() {
  const params = useParams<{ patchId: string }>();
  const id = params.patchId;
  const patch = usePatch(id);
  const events = usePatchEvents(id);
  const status = useRemediationStatus();
  const gate = useSandboxGate();
  const viewer = useViewer();
  const p = patch.data;
  const pr = usePullRequest(id, p !== undefined && p.delivery === "pull_request" && p.state !== "proposed");
  const files = p ? splitDiffByFile(p.diff, p.filesTouched[0] ?? "patch") : [];

  return (
    <div className="space-y-6">
      <PageHeader
        module="fixes"
        title="Proposed fix"
        trail={[{ label: "AI Fix Center", href: "/remediation" }, { label: "Proposed fix" }]}
      />
      <WhatIsThisPage>
        <p>
          This is one proposed fix. Read the changes, the checks and the evidence before you approve. Approving records your decision; it does not by itself change your
          code or your repository.
        </p>
        <p className="mt-2">The AI cannot change a finding&apos;s severity or status. Those come from the deterministic checks and re-scans.</p>
      </WhatIsThisPage>

      {patch.isPending ? (
        <div role="status" aria-label="Loading fix" className="h-32 animate-pulse rounded-xl bg-fixes-emerald-50" />
      ) : patch.error || !p ? (
        <ErrorNotice title="Could not load this fix" error={patch.error} onRetry={() => void patch.refetch()} />
      ) : (
        <>
          <section aria-label="Summary" className="space-y-3">
            <h2 className="break-all font-heading text-xl font-semibold">{p.filesTouched[0] ?? "Proposed fix"}{p.filesTouched.length > 1 ? ` and ${p.filesTouched.length - 1} more` : ""}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <AiGeneratedLabel origin={p.origin} />
              <VerificationBadge patch={p} />
              <span className="text-xs text-slate-600">{STATE_LABEL[p.state]}</span>
            </div>
            <p className="text-sm text-slate-700">
              <Link href={`/findings/${encodeURIComponent(p.findingId)}`} className="text-fixes-emerald-700 underline">
                View the finding
              </Link>
            </p>
            <div className="rounded-xl border border-audits-violet-200 bg-audits-violet-50 p-4">
              <p className="text-sm font-semibold text-audits-violet-900">{p.origin === "ai" ? "Why this should fix it (AI-generated)" : "Why this should fix it"}</p>
              {/* Plain text only: AI output is untrusted. */}
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-audits-violet-900">{p.rationale}</p>
            </div>
            {p.failedReason ? <p className="text-sm text-slate-700">Closed because: {p.failedReason}</p> : null}
          </section>

          {status.isPending || gate.isPending ? null : <GateBanners status={status.data} sandbox={gate.data} />}

          <section aria-labelledby="actions" className="space-y-2">
            <h2 id="actions" className={h2}>Actions</h2>
            <PatchActions patch={p} status={status.data} sandbox={gate.data} viewer={viewer} />
          </section>

          {p.delivery === "pull_request" && p.state !== "proposed" ? (
            <section aria-labelledby="pr" className="space-y-2">
              <h2 id="pr" className={h2}>Pull request</h2>
              {pr.isPending ? (
                <p className="text-sm">Loading…</p>
              ) : pr.data ? (
                <PullRequestPanel pr={pr.data} />
              ) : pr.error ? (
                <ErrorNotice title="Could not load the pull request" error={pr.error} onRetry={() => void pr.refetch()} />
              ) : (
                <p className="text-sm text-slate-700">No pull request has been opened for this patch yet.</p>
              )}
            </section>
          ) : null}

          <section aria-labelledby="checks" className="space-y-2">
            <h2 id="checks" className={h2}>Automatic checks</h2>
            <ValidationChecks validation={p.validation} status={p.validationStatus} />
            {p.newDependencies.length > 0 ? (
              <div className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-3 text-sm text-performance-amber-900">
                <p className="font-semibold">New dependencies (warning)</p>
                <p>This patch adds libraries. Review them yourself before approving.</p>
                <ul className="mt-1 list-disc pl-5">
                  {p.newDependencies.map((d) => (
                    <li key={`${d.ecosystem}:${d.name}`}>
                      {d.name}@{d.version} ({d.ecosystem})
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          <section aria-labelledby="diff" className="space-y-3">
            <h2 id="diff" className={h2}>Changes ({p.filesTouched.length} {p.filesTouched.length === 1 ? "file" : "files"}, +{p.additions} -{p.deletions})</h2>
            {p.diff.length === 0 ? (
              <p className="text-sm text-slate-700">
                No diff is shown{p.validationStatus !== "passed" ? ", because the patch did not pass the automatic checks" : ""}.
              </p>
            ) : (
              files.map((f, i) => <DiffViewer key={`${f.path}-${i}`} file={f} />)
            )}
          </section>

          <section aria-labelledby="verification" className="space-y-2">
            <h2 id="verification" className={h2}>Verification</h2>
            <VerificationPanel patch={p} />
          </section>

          <section aria-labelledby="history" className="space-y-2">
            <h2 id="history" className={h2}>History</h2>
            {events.isPending ? (
              <div role="status" aria-label="Loading history" className="h-16 animate-pulse rounded-xl bg-fixes-emerald-50" />
            ) : events.error ? (
              <ErrorNotice title="Could not load history" error={events.error} onRetry={() => void events.refetch()} />
            ) : (
              <PatchHistory events={events.data?.events ?? []} />
            )}
          </section>
        </>
      )}
    </div>
  );
}
