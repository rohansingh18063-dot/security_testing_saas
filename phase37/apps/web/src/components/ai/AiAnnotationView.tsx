import type { ReactNode } from "react";
import { sanitizeAiText } from "@/lib/ai/text";
import type { AiAnnotation } from "@/lib/ai/types";
import { AiLabel } from "./AiLabel";
import { EvidenceList } from "./EvidenceList";
import { CONFIDENCE_TEXT, KIND_TITLE, confidenceText, triageText } from "./triage-text";

/** Safe title for an unknown kind. */
function kindTitle(kind: string): string {
  return kind in KIND_TITLE ? KIND_TITLE[kind as AiAnnotation["kind"]] : "AI note";
}

/**
 * One AI annotation, presentational only (no hooks), so it renders identically
 * on the server and in tests. Rules enforced here:
 *  - AiLabel is ALWAYS rendered first; there is no code path without it.
 *  - Text is rendered as plain text after sanitising. No HTML, no markdown.
 *  - An annotation with no evidence is NOT shown: unsupported AI claims are hidden.
 *  - A triage suggestion sits BESIDE the deterministic result (`deterministic`),
 *    never replaces it, and says so.
 */
export function AiAnnotationView({
  annotation,
  findingId,
  deterministic,
  feedback,
}: {
  annotation: AiAnnotation;
  /** Where evidence links point. Narratives pass null and rely on per-finding links elsewhere. */
  findingId: string | null | undefined;
  /** The engine's own severity/status chips, rendered next to a triage suggestion. */
  deterministic?: ReactNode;
  feedback?: ReactNode;
}) {
  const evidence = Array.isArray(annotation.evidence) ? annotation.evidence : [];
  const summary = sanitizeAiText(annotation.summary);
  const title = kindTitle(annotation.kind);

  if (evidence.length === 0 || summary.length === 0) {
    return (
      <article data-ai-annotation="hidden" className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <AiLabel />
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-sm text-slate-700">
          The AI produced a note without pointing to any evidence in your code, so it is not shown. Only evidence-linked
          AI notes are displayed.
        </p>
      </article>
    );
  }

  const body = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <AiLabel />
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-xs text-slate-600">{confidenceText(annotation.confidence)}</span>
      </div>
      {annotation.kind === "triage" ? (
        <p className="text-sm font-semibold text-slate-900">{triageText(annotation.triageSuggestion)}</p>
      ) : null}
      <p className="whitespace-pre-line text-sm text-slate-800">{summary}</p>
      <EvidenceList findingId={findingId} evidence={evidence} />
      <p className="text-xs text-slate-600">
        Model {sanitizeAiText(annotation.model).slice(0, 80) || "unknown"}, prompt version{" "}
        {sanitizeAiText(annotation.promptVersion).slice(0, 40) || "unknown"}. Check the evidence yourself before relying on this.
      </p>
      {feedback}
    </div>
  );

  return (
    <article data-ai-annotation="shown" className="rounded-xl border border-overview-blue-200 bg-white p-4">
      {annotation.kind === "triage" && deterministic ? (
        <div className="grid gap-4 md:grid-cols-2">
          <section aria-label="Deterministic result" className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold">Decided by the built-in checks</p>
            <div className="flex flex-wrap items-center gap-2">{deterministic}</div>
            <p className="text-xs text-slate-700">
              This is the official result. The AI suggestion beside it never changes severity or status.
            </p>
          </section>
          <section aria-label="AI suggestion">{body}</section>
        </div>
      ) : (
        body
      )}
    </article>
  );
}

// Re-exported so tests can assert every confidence value has wording.
export { CONFIDENCE_TEXT };
