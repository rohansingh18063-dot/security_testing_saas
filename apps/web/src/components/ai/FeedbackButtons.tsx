"use client";

import { useState } from "react";
import type { FeedbackValue } from "@/lib/ai/types";

type State = "idle" | "sending" | "sent" | "failed";

/** Helpful / not helpful. Feedback never alters the finding; it only rates the AI note. */
export function FeedbackButtons({ onSend }: { onSend: (value: FeedbackValue) => Promise<void> }) {
  const [state, setState] = useState<State>("idle");
  const send = async (value: FeedbackValue) => {
    setState("sending");
    try {
      await onSend(value);
      setState("sent");
    } catch {
      setState("failed");
    }
  };
  const btn =
    "min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-overview-blue-700 disabled:opacity-60";
  if (state === "sent") return <p role="status" className="text-sm text-slate-700">Thanks. Your feedback was saved. It does not change this finding.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-slate-700">Was this AI note useful?</span>
      <button type="button" className={btn} disabled={state === "sending"} onClick={() => void send("helpful")}>
        Helpful
      </button>
      <button type="button" className={btn} disabled={state === "sending"} onClick={() => void send("not_helpful")}>
        Not helpful
      </button>
      {state === "failed" ? <span role="alert" className="text-sm text-security-rose-900">Feedback could not be saved. Try again later.</span> : null}
    </div>
  );
}
