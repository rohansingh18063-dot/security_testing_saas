import { AI_LABEL_TEXT } from "@/lib/ai/text";

/**
 * The mandatory label for every piece of AI output. The text is fixed here and
 * cannot be overridden by a prop or by the API (the DTO's own `label` is ignored).
 */
export function AiLabel() {
  return (
    <span
      data-ai-label="true"
      className="inline-flex items-center gap-1 rounded-md border border-overview-blue-200 bg-overview-blue-50 px-2 py-1 text-xs font-semibold text-overview-blue-900"
    >
      <span aria-hidden="true">AI</span>
      <span>{AI_LABEL_TEXT}</span>
    </span>
  );
}
