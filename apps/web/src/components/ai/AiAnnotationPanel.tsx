"use client";

import type { ReactNode } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { isAiDisabledError } from "@/lib/ai/errors";
import { useAiFeedback, useExplainFinding, useFindingAi } from "@/lib/ai/ai-api";
import { AiAnnotationView } from "./AiAnnotationView";
import { AiDisabledNotice } from "./AiDisabledNotice";
import { AiLabel } from "./AiLabel";
import { FeedbackButtons } from "./FeedbackButtons";

/**
 * AI section for the finding detail page. Mount it as its own section BELOW the
 * deterministic sections; pass the engine's severity/status chips as `deterministic`
 * so a triage suggestion is shown beside them.
 * Nothing here can change severity, status or any check outcome.
 */
export function AiAnnotationPanel({ findingId, deterministic }: { findingId: string; deterministic?: ReactNode }) {
  const query = useFindingAi(findingId);
  const explain = useExplainFinding(findingId);
  const feedback = useAiFeedback(findingId);

  return (
    <section id="ai" aria-labelledby="ai-panel-title" className="space-y-3 rounded-xl border border-overview-blue-200 bg-overview-blue-50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="ai-panel-title" className="font-heading text-lg font-semibold">
          AI help for this finding
        </h2>
        <AiLabel />
      </div>

      {query.isPending ? (
        <div role="status" aria-label="Loading AI notes" className="h-16 animate-pulse rounded-lg bg-white" />
      ) : isAiDisabledError(query.error) || isAiDisabledError(explain.error) ? (
        <AiDisabledNotice />
      ) : query.error ? (
        <ErrorNotice title="Could not load AI notes" error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          {query.data.length === 0 ? (
            <p className="text-sm text-slate-800">
              There is no AI note for this finding yet. You can ask for an explanation. The result is a suggestion only
              and the severity and status above stay as the built-in checks decided.
            </p>
          ) : (
            <div className="space-y-3">
              {query.data.map((a) => (
                <AiAnnotationView
                  key={a.id}
                  annotation={a}
                  findingId={findingId}
                  deterministic={deterministic}
                  feedback={<FeedbackButtons onSend={(value) => feedback.mutateAsync({ annotationId: a.id, value })} />}
                />
              ))}
            </div>
          )}
          <div className="space-y-2">
            <button
              type="button"
              disabled={explain.isPending}
              onClick={() => explain.mutate()}
              className="min-h-[44px] rounded-lg bg-overview-blue-700 px-4 text-sm font-medium text-white hover:bg-overview-blue-900 focus:outline-none focus:ring-2 focus:ring-overview-blue-700 focus:ring-offset-2 disabled:opacity-60"
            >
              {explain.isPending ? "Asking the AI..." : "Explain this finding (AI)"}
            </button>
            <p className="text-xs text-slate-700">
              Redacted code excerpts near the evidence lines are sent to your chosen AI provider. Secret values are removed
              first.
            </p>
            {explain.error && !isAiDisabledError(explain.error) ? (
              <ErrorNotice title="The AI explanation did not work" error={explain.error} />
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
