"use client";

import { useState } from "react";
import type { HypothesisDto, HypothesisReviewRequest } from "@/lib/advisory/types";
import { LIMITS } from "@/lib/advisory/evidence-rules";
import { AiGeneratedLabel } from "./AdvisoryBanner";

const CONFIDENCE: Record<string, string> = { low: "Low confidence", medium: "Medium confidence" };
const REVIEW: Record<string, string> = {
  unreviewed: "Needs a person to review",
  confirmed: "Confirmed by a reviewer, needs follow-up",
  dismissed: "Dismissed by a reviewer",
};

function ReviewControls({ h, busy, onReview }: { h: HypothesisDto; busy: boolean; onReview: (id: string, body: HypothesisReviewRequest) => void }) {
  const [note, setNote] = useState("");
  const send = (decision: "confirmed" | "dismissed") => onReview(h.id, { decision, ...(note.trim() ? { note: note.trim() } : {}) });
  return (
    <div className="space-y-2">
      <label htmlFor={`rv-${h.id}`} className="text-xs font-medium text-slate-700">Review note (optional)</label>
      <textarea
        id={`rv-${h.id}`}
        rows={2}
        maxLength={LIMITS.review}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => send("confirmed")} className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium hover:bg-slate-50 disabled:opacity-60">
          Confirm after checking the code
        </button>
        <button type="button" disabled={busy} onClick={() => send("dismissed")} className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium hover:bg-slate-50 disabled:opacity-60">
          Dismiss
        </button>
      </div>
    </div>
  );
}

/**
 * Business logic hypotheses (module 14). Each is a question for a human with code evidence.
 * An item without evidence is not shown as a hypothesis at all: it would be an unsupported claim.
 * Text only; evidence is a file, line range and hash, never a code snippet. `onReview` is optional (read-only if absent).
 */
export function HypothesisList({
  items,
  onReview,
  busy = false,
}: {
  items: HypothesisDto[];
  onReview?: (id: string, body: HypothesisReviewRequest) => void;
  busy?: boolean;
}) {
  const supported = items.filter((h) => Array.isArray(h.evidence) && h.evidence.length > 0);
  const dropped = items.length - supported.length;
  if (supported.length === 0) {
    return (
      <p className="text-sm text-slate-700">
        {dropped > 0 ? `${dropped} item(s) were hidden because they have no evidence in your code. ` : ""}
        No evidence-backed hypotheses to show.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {supported.map((h) => (
          <li key={h.id} data-review-status={h.reviewStatus} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-heading text-base font-semibold">{h.title}</h3>
              <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-xs">Hypothesis, not a finding</span>
              {h.origin === "ai_generated" || h.label === "AI-generated" ? <AiGeneratedLabel /> : null}
              <span className="text-xs text-slate-600">{CONFIDENCE[h.confidence] ?? "Low confidence"}</span>
            </div>
            <p className="text-sm text-slate-800">{h.description}</p>
            <div>
              <p className="text-xs font-medium text-slate-700">Evidence in your code</p>
              <ul className="mt-1 space-y-0.5 text-xs text-slate-700">
                {h.evidence.map((e, i) => (
                  <li key={`${e.file}:${e.startLine}:${i}`}>
                    <code>{e.file}</code>, lines {e.startLine} to {e.endLine} (snippet hash <code>{e.snippetHash.slice(0, 12)}</code>)
                  </li>
                ))}
              </ul>
            </div>
            <p className="text-xs text-slate-700">{REVIEW[h.reviewStatus] ?? REVIEW.unreviewed}</p>
            {h.reviewNote ? <p className="whitespace-pre-wrap text-xs text-slate-700">Reviewer note: {h.reviewNote}</p> : null}
            {onReview && h.reviewStatus === "unreviewed" ? <ReviewControls h={h} busy={busy} onReview={onReview} /> : null}
            {h.reviewStatus === "unreviewed" ? (
              <p className="text-xs text-slate-600">Check this against how your product is meant to work. Only you can confirm it.</p>
            ) : null}
          </li>
        ))}
      </ul>
      {dropped > 0 ? <p className="text-xs text-slate-600">{dropped} item(s) without evidence were hidden.</p> : null}
    </div>
  );
}
