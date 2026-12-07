import type { ReactNode } from "react";
import { getModule } from "@/components/ModuleTheme";

/** Marks a page or section as advisory: guidance for a human, not a pass/fail result. */
export function AdvisoryBanner({ children }: { children?: ReactNode }) {
  return (
    <div role="note" className={`rounded-xl border p-4 text-sm ${getModule("architecture").panel}`}>
      <p className="font-semibold">Advisory only</p>
      <p className="mt-1">
        This is guidance for a person to review. It never produces a passed result and it does not change any audit score, finding or check.
      </p>
      {children}
    </div>
  );
}

/** Privacy evidence is legally sensitive; shown above the checklist and cannot be dismissed. */
export function LegalReviewBanner() {
  return (
    <div role="note" className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-4 text-sm text-performance-amber-900">
      <p className="font-semibold">Needs legal review</p>
      <p className="mt-1">
        This checklist helps you collect privacy evidence. It is not legal advice and it does not say you comply with any law or
        standard. Ask a qualified lawyer to review it before you rely on it or share it with customers or regulators.
      </p>
    </div>
  );
}

/** Label for items an AI model proposed. AI output never changes a severity, status or check outcome. */
export function AiGeneratedLabel() {
  return (
    <span className="inline-flex items-center rounded-full border border-audits-violet-200 bg-audits-violet-50 px-2 py-0.5 text-xs font-medium text-audits-violet-900">
      AI-generated
    </span>
  );
}

/** Server-supplied disclaimer text (AdvisoryOverviewDto.disclaimers). Plain text; the privacy ones are marked for legal review in the API. */
export function Disclaimer({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <p role="note" className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
      {text}
    </p>
  );
}
