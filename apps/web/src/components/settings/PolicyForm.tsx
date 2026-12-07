"use client";

import type { OrgPolicyDto } from "@audit/shared";
import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useUpdatePolicy } from "@/lib/settings-api";
import { primaryBtn, inputCls } from "./SettingsFrame";
import { centsToDollarsText, LLM_POLICY_OPTIONS, llmEffect, parseBudgetDollarsToCents, type LlmPolicy } from "./policy-format";

const LATER_FEATURES: readonly { id: string; label: string; text: string }[] = [
  { id: "ai-fixes", label: "AI fixes", text: "Let the AI propose code fixes for findings." },
  { id: "run-tests", label: "Run project tests", text: "Run your project's own test suite during an audit." },
  { id: "live-scans", label: "Live-site scans", text: "Scan a running website, not just code." },
];

export function PolicyForm({ policy, canEdit }: { policy: OrgPolicyDto; canEdit: boolean }) {
  const [llm, setLlm] = useState<LlmPolicy>(policy.llmPolicy);
  const [budgetText, setBudgetText] = useState(centsToDollarsText(policy.monthlyAiBudgetCents));
  const [saved, setSaved] = useState(false);
  const update = useUpdatePolicy();

  const budget = parseBudgetDollarsToCents(budgetText);
  const budgetInvalid = budget === undefined;
  const dirty = llm !== policy.llmPolicy || (budget !== undefined && budget !== policy.monthlyAiBudgetCents);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || budget === undefined) return;
    setSaved(false);
    update.mutate({ llmPolicy: llm, monthlyAiBudgetCents: budget }, { onSuccess: () => setSaved(true) });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6" aria-label="AI and data policy">
      <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
        <label htmlFor="llm-policy" className="font-semibold">
          What may be sent to an AI provider
        </label>
        <select
          id="llm-policy"
          value={llm}
          disabled={!canEdit}
          onChange={(e) => {
            setLlm(e.target.value as LlmPolicy);
            setSaved(false);
          }}
          aria-describedby="llm-effect"
          className={inputCls}
        >
          {LLM_POLICY_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <p id="llm-effect" className="text-sm text-slate-700">
          <span className="font-medium">What happens: </span>
          {llmEffect(llm)}
        </p>
      </section>

      <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
        <label htmlFor="ai-budget" className="font-semibold">
          Monthly AI budget (US dollars)
        </label>
        <input
          id="ai-budget"
          inputMode="decimal"
          value={budgetText}
          disabled={!canEdit}
          onChange={(e) => {
            setBudgetText(e.target.value);
            setSaved(false);
          }}
          aria-invalid={budgetInvalid}
          aria-describedby="ai-budget-help"
          placeholder="No limit"
          className={`${inputCls} max-w-xs`}
        />
        <p id="ai-budget-help" className={`text-sm ${budgetInvalid ? "text-security-rose-700" : "text-slate-700"}`}>
          {budgetInvalid
            ? "Enter an amount like 25 or 25.50, or leave it empty for no limit."
            : "Leave empty for no limit. When the budget is used up, AI features pause until next month."}
        </p>
      </section>

      <section aria-labelledby="later-title" className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <h2 id="later-title" className="font-semibold">
          Features not available yet
        </h2>
        {LATER_FEATURES.map((f) => (
          <div key={f.id} className="flex items-start gap-3">
            <input id={f.id} type="checkbox" role="switch" checked={false} disabled aria-describedby={`${f.id}-help`} className="mt-1 h-5 w-5" />
            <div>
              <label htmlFor={f.id} className="text-sm font-medium text-slate-700">
                {f.label}
              </label>
              <p id={`${f.id}-help`} className="text-sm text-slate-600">
                {f.text} Available in a later phase.
              </p>
            </div>
          </div>
        ))}
      </section>

      {update.error ? <ErrorNotice title="Could not save the policy" error={update.error} /> : null}
      {saved ? (
        <p role="status" className="text-sm text-settings-cyan-900">
          Policy saved.
        </p>
      ) : null}
      {canEdit ? (
        <button type="submit" disabled={!dirty || budgetInvalid || update.isPending} className={primaryBtn}>
          {update.isPending ? "Saving..." : "Save policy"}
        </button>
      ) : null}
    </form>
  );
}
