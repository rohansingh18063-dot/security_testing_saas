"use client";

import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useAuditNarrative } from "@/lib/ai/ai-api";
import { isAiDisabledError } from "@/lib/ai/errors";
import type { AiNarrative } from "@/lib/ai/types";
import { AiAnnotationView } from "./AiAnnotationView";
import { AiDisabledNotice } from "./AiDisabledNotice";
import { AiLabel } from "./AiLabel";

/** Presentational part (no hooks) so tests can render it for every state. */
export function AuditNarrativeView({ narrative }: { narrative: AiNarrative | null }) {
  return (
    <section aria-labelledby="ai-narrative-title" className="space-y-3 rounded-xl border border-overview-blue-200 bg-overview-blue-50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="ai-narrative-title" className="font-heading text-lg font-semibold">
          Plain-language summary
        </h2>
        <AiLabel />
      </div>
      {narrative ? (
        <AiAnnotationView annotation={{ ...narrative, findingId: narrative.findingId ?? "" }} findingId={narrative.findingId ?? null} />
      ) : (
        <p className="text-sm text-slate-800">
          No AI summary exists for this audit. Summaries are made only when AI is switched on and your data-handling
          choice allows it.
        </p>
      )}
      <p className="text-xs text-slate-700">
        This summary is written by AI to help you read the results. Scores, severities and check outcomes above come only
        from the built-in checks and are not changed by it.
      </p>
    </section>
  );
}

/** Mount on the audit result / Overview page for the latest finished audit. */
export function AuditNarrativeCard({ auditId }: { auditId: string }) {
  const query = useAuditNarrative(auditId);
  if (query.isPending) return <div role="status" aria-label="Loading AI summary" className="h-20 animate-pulse rounded-xl bg-overview-blue-50" />;
  if (isAiDisabledError(query.error)) return <AiDisabledNotice />;
  if (query.error) return <ErrorNotice title="Could not load the AI summary" error={query.error} onRetry={() => void query.refetch()} />;
  return <AuditNarrativeView narrative={query.data} />;
}
