"use client";

import { useState, type FormEvent } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { LIMITS, looksLikeSecret } from "@/lib/advisory/evidence-rules";

/** Plain-text business rules the user wants checked against. Saved as a new version; the API validates again. */
export function BusinessRulesForm({
  current,
  busy,
  error,
  onSave,
}: {
  current: { version: number; rulesText: string; createdAt: string } | null;
  busy: boolean;
  error: unknown;
  onSave: (rulesText: string) => Promise<void>;
}) {
  const [text, setText] = useState(current?.rulesText ?? "");
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (t.length === 0) return setProblem("Write at least one rule.");
    if (t.length > LIMITS.rules) return setProblem(`Keep the rules under ${LIMITS.rules} characters.`);
    if (looksLikeSecret(t)) return setProblem("This looks like it contains a secret. Describe the rule without pasting keys or tokens.");
    setProblem(null);
    try {
      await onSave(t);
    } catch {
      // Surfaced through the `error` prop.
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <h2 className="font-heading text-lg font-semibold">Your business rules</h2>
      <p className="text-sm text-slate-700">
        Write the rules your product must follow, in plain words. They help point hypotheses at the right code. Saving creates a new version
        {current ? ` (current version ${current.version})` : ""}.
      </p>
      <label htmlFor="rules-text" className="text-sm font-medium">Rules</label>
      <textarea
        id="rules-text"
        rows={6}
        maxLength={LIMITS.rules}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-invalid={!!problem}
        className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
      />
      {problem ? <p role="alert" className="text-sm text-security-rose-900">{problem}</p> : null}
      {error ? <ErrorNotice title="Could not save the rules" error={error} /> : null}
      <button
        type="submit"
        disabled={busy}
        className="min-h-[44px] rounded-lg bg-architecture-indigo-700 px-4 text-sm font-medium text-white hover:bg-architecture-indigo-900 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-700"
      >
        {busy ? "Saving..." : "Save rules"}
      </button>
    </form>
  );
}
