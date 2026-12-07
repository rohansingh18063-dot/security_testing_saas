"use client";

import { isTerminalAudit, type AuditDto, type AuditEvent } from "@audit/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { AuditProgress } from "@/components/audit/AuditProgress";
import { CancelDialog } from "@/components/audit/CancelDialog";
import StackCard from "@/components/audit/StackCard";
import { AuditNarrativeCard } from "@/components/ai/AuditNarrativeCard";
import { SarifDownloadButton } from "@/components/audit/SarifDownloadButton";
import { BaselineDialog } from "@/components/suppressions/BaselineDialog";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { ApiError } from "@/lib/api-client";
import { getDetection } from "@/lib/audit-plan-api";
import { useAuditFindings } from "@/lib/security-api";
import { AUDITS_QUERY_KEY, auditQueryKey, cancelAudit, getAudit, openAuditEvents } from "@/lib/audits-api";

/** Short sentence for the screen-reader live region. */
function describeEvent(e: AuditEvent, audit: AuditDto | undefined): string | null {
  const moduleId = typeof e.payload.moduleId === "string" ? e.payload.moduleId : undefined;
  const name = audit?.modules.find((m) => m.moduleId === moduleId)?.name ?? (moduleId ? `Module ${moduleId}` : "A module");
  switch (e.type) {
    case "audit.started":
      return "Audit started.";
    case "detect.completed":
      return "Stack detection finished.";
    case "module.started":
      return `${name} started.`;
    case "module.completed":
      return `${name} finished.`;
    case "module.not_assessed":
      return `${name} was not assessed.`;
    case "module.error":
      return `${name} hit an error.`;
    case "module.retrying":
      return `${name} is being retried.`;
    case "audit.cancel_requested":
      return "Cancel requested.";
    case "audit.cancelled":
      return "Audit cancelled.";
    case "audit.completed":
      return "Audit finished.";
    case "audit.failed":
      return "Audit failed.";
    default:
      return null;
  }
}

export default function AuditPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const qc = useQueryClient();
  const [retries, setRetries] = useState<Record<string, number>>({});
  const [announcement, setAnnouncement] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [baselineOpen, setBaselineOpen] = useState(false);

  const audit = useQuery({
    queryKey: auditQueryKey(id),
    queryFn: ({ signal }) => getAudit(id, signal),
    enabled: id.length > 0,
  });
  const data = audit.data;
  const terminal = data ? isTerminalAudit(data.status) : false;
  const projectId = data?.projectId;
  // Baseline needs every finding of this audit, and only once the audit is over.
  const auditFindings = useAuditFindings(terminal ? id : null);

  const detection = useQuery({
    queryKey: ["projects", projectId, "detection"],
    queryFn: () => getDetection(projectId as string),
    enabled: !!projectId,
  });

  // Live stream: replays stored events, then pushes new ones. Each event refreshes the audit.
  const handleEvent = useCallback(
    (e: AuditEvent) => {
      if (e.type === "module.retrying" && typeof e.payload.moduleId === "string") {
        const attempt = typeof e.payload.attempt === "number" ? e.payload.attempt : undefined;
        const moduleId = e.payload.moduleId;
        if (attempt !== undefined) setRetries((r) => ({ ...r, [moduleId]: attempt }));
      }
      const current = qc.getQueryData<AuditDto>(auditQueryKey(id));
      const text = describeEvent(e, current);
      if (text) setAnnouncement(text);
      void qc.invalidateQueries({ queryKey: auditQueryKey(id) });
      if (e.type === "audit.completed" || e.type === "audit.failed" || e.type === "audit.cancelled") {
        void qc.invalidateQueries({ queryKey: AUDITS_QUERY_KEY });
      }
    },
    [id, qc],
  );

  const hasAudit = !!data;
  useEffect(() => {
    if (!id || !hasAudit || terminal) return;
    return openAuditEvents(id, {
      onEvent: handleEvent,
      onPoll: (a) => qc.setQueryData(auditQueryKey(id), a),
    });
  }, [id, hasAudit, terminal, handleEvent, qc]);

  const cancel = useMutation({
    mutationFn: () => cancelAudit(id),
    onSuccess: () => {
      setConfirmOpen(false);
      setAnnouncement("Cancel requested.");
      void qc.invalidateQueries({ queryKey: auditQueryKey(id) });
    },
  });

  const trail = [{ label: "Audit History", href: "/history" }, { label: "Audit" }];

  if (audit.isPending) {
    return (
      <div className="space-y-6">
        <PageHeader module="history" title="Audit" trail={trail} />
        <div role="status" aria-label="Loading audit" className="space-y-3">
          <div className="h-8 w-1/2 animate-pulse rounded bg-audits-violet-50" />
          <div className="h-32 animate-pulse rounded-xl bg-audits-violet-50" />
        </div>
      </div>
    );
  }

  if (audit.error || !data) {
    const notFound = audit.error instanceof ApiError && audit.error.status === 404;
    return (
      <div className="space-y-6">
        <PageHeader module="history" title="Audit" trail={trail} />
        <ErrorNotice
          title={notFound ? "Audit not found" : "Could not load this audit"}
          error={audit.error}
          onRetry={notFound ? undefined : () => void audit.refetch()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader module="history" title="Audit" trail={trail} />
      <WhatIsThisPage>
        <p>
          This page follows one audit. Modules that have no scanner yet are shown as Not assessed with
          the reason; they are never shown as passed.
        </p>
      </WhatIsThisPage>

      <p className="text-sm text-slate-700">
        Profile: <span className="font-medium capitalize">{data.profile}</span> ·{" "}
        <Link href={`/projects/${data.projectId}`} className="text-audits-violet-700 underline">
          View project
        </Link>
      </p>

      {/* Visually hidden live region announcing events to screen readers. */}
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      {cancel.error ? <ErrorNotice title="Could not cancel the audit" error={cancel.error} /> : null}

      <AuditProgress audit={data} retries={retries} onCancel={() => setConfirmOpen(true)} />

      <StackCard detection={detection.data?.detection ?? null} />

      {terminal ? (
        <section aria-labelledby="audit-actions-title" className="space-y-3">
          <h2 id="audit-actions-title" className="font-heading text-lg font-semibold">
            Export and baseline
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <SarifDownloadButton auditId={data.id} />
            <button
              type="button"
              onClick={() => setBaselineOpen(true)}
              disabled={!auditFindings.data || auditFindings.data.findings.length === 0}
              className="min-h-[44px] rounded-lg bg-findings-orange-700 px-4 text-sm font-medium text-white hover:bg-findings-orange-900 focus:outline-none focus:ring-2 focus:ring-findings-orange-700 focus:ring-offset-2 disabled:opacity-60"
            >
              Accept current findings as a starting point
            </button>
          </div>
          {auditFindings.error ? <ErrorNotice title="Could not load the findings of this audit" error={auditFindings.error} onRetry={() => void auditFindings.refetch()} /> : null}
        </section>
      ) : null}

      {terminal && data.id ? <AuditNarrativeCard auditId={data.id} /> : null}

      {baselineOpen && auditFindings.data ? (
        <BaselineDialog
          auditId={data.id}
          findings={auditFindings.data.findings.map((f) => ({ id: f.id, title: f.title, severity: f.severity, filePath: f.filePath, line: f.line }))}
          onClose={() => setBaselineOpen(false)}
        />
      ) : null}

      <CancelDialog
        open={confirmOpen}
        busy={cancel.isPending}
        onConfirm={() => cancel.mutate()}
        onClose={() => setConfirmOpen(false)}
      />
    </div>
  );
}
