"use client";

import { useEffect, useState } from "react";
import { AiDisabledNotice } from "@/components/ai/AiDisabledNotice";
import { PolicyTierPicker } from "@/components/ai/PolicyTierPicker";
import { UsageSummary } from "@/components/ai/UsageSummary";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { useAiSettings, useAiUsage, useUpdateAiSettings } from "@/lib/ai/ai-api";
import { isAiDisabledError } from "@/lib/ai/errors";
import { microsToInput } from "@/lib/ai/money";
import { buildUpdate, hasCurrentStandardAcceptance, needsStandardAcceptance, validateBudgets } from "@/lib/ai/settings-form";
import type { LlmPolicyTier } from "@/lib/ai/types";

const h2 = "font-heading text-lg font-semibold";

export default function AiSettingsPage() {
  const settings = useAiSettings();
  const usage = useAiUsage();
  const save = useUpdateAiSettings();

  const [tier, setTier] = useState<LlmPolicyTier | null>(null);
  const [aiOn, setAiOn] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [perAudit, setPerAudit] = useState("");
  const [perOrg, setPerOrg] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Load the saved values into the form once (and again after a successful save refetch).
  const data = settings.data;
  useEffect(() => {
    if (!data) return;
    setAiOn(data.aiEnabled);
    setTier(data.policyTier);
    setPerAudit(microsToInput(data.perAuditBudgetMicros));
    setPerOrg(microsToInput(data.perOrgMonthlyBudgetMicros));
    setAccepted(false);
  }, [data]);

  const budgetCheck = validateBudgets({ perAudit, perOrgMonthly: perOrg });
  const budgetErrors = budgetCheck.ok ? {} : budgetCheck.errors;

  const onSave = () => {
    if (!data) return;
    setSaved(false);
    const built = buildUpdate({ current: data, tier, accepted, aiEnabled: aiOn, budgets: { perAudit, perOrgMonthly: perOrg } });
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    setFormError(null);
    save.mutate(built.body, { onSuccess: () => setSaved(true) });
  };

  const input =
    "min-h-[44px] w-40 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-settings-cyan-700";

  return (
    <div className="space-y-6">
      <PageHeader module="settings" title="AI settings" trail={[{ label: "Settings", href: "/settings" }, { label: "AI" }]} />
      <WhatIsThisPage>
        <p>
          This page decides whether and how AI may help explain your findings, and how much it may cost. AI only writes
          suggestions and summaries. It never changes a severity, a status or a check result, and it never sees secret
          values.
        </p>
        <p className="mt-2">AI is off by default. Until a platform administrator switches it on, nothing is sent anywhere.</p>
      </WhatIsThisPage>

      {settings.isPending ? (
        <div role="status" aria-label="Loading AI settings" className="h-32 animate-pulse rounded-xl bg-settings-cyan-50" />
      ) : isAiDisabledError(settings.error) ? (
        <AiDisabledNotice showSettingsLink={false} />
      ) : settings.error || !data ? (
        <ErrorNotice title="Could not load AI settings" error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <>
          {!data.featureEnabled ? <AiDisabledNotice showSettingsLink={false} /> : null}
          {data.featureEnabled && data.policyTier === null ? (
            <p className="rounded-xl border border-findings-orange-200 bg-findings-orange-50 p-3 text-sm text-findings-orange-900">
              You have not chosen a data-handling option yet, so AI does not run for your organisation.
            </p>
          ) : null}
          {data.providerConfigured === false && data.policyTier !== null ? (
            <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">
              No AI provider is set up for this option, so AI requests are refused until one is.
            </p>
          ) : null}

          <section className="space-y-2" aria-labelledby="optin-title">
            <h2 id="optin-title" className={h2}>Use AI for this organisation</h2>
            <label className="flex min-h-[44px] items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-1 h-5 w-5"
                checked={aiOn}
                onChange={(e) => {
                  setAiOn(e.target.checked);
                  setSaved(false);
                }}
              />
              <span>
                Allow AI to help explain findings for this organisation. This is off until an owner turns it on here. It
                also needs a data-handling option below, and the platform switch above to be on. Turning it off stops all
                AI requests for your organisation.
              </span>
            </label>
          </section>

          <section className="space-y-4" aria-labelledby="policy-title">
            <h2 id="policy-title" className="sr-only">Data handling</h2>
            <PolicyTierPicker
              value={tier}
              onChange={(t) => {
                setTier(t);
                setSaved(false);
              }}
              available={data.availableTiers}
              accepted={accepted}
              onAcceptedChange={setAccepted}
              needsAcceptance={tier !== null && needsStandardAcceptance(data, tier)}
            />
            {data.standardTermsAcceptedAt && hasCurrentStandardAcceptance(data) ? (
              <p className="text-sm text-slate-800">Standard terms accepted on {formatDateTime(data.standardTermsAcceptedAt)}.</p>
            ) : data.standardTermsAcceptedAt ? (
              <p className="text-sm text-slate-800">
                You accepted an earlier version of the Standard wording. The wording changed, so you must accept it again to use that tier.
              </p>
            ) : null}
          </section>

          <section className="space-y-3" aria-labelledby="budget-title">
            <h2 id="budget-title" className={h2}>Spending limits</h2>
            <p className="text-sm text-slate-800">
              When a limit is reached, AI calls stop. Your audits and all built-in results keep working.
            </p>
            <div className="flex flex-wrap gap-6">
              <div className="space-y-1">
                <label htmlFor="budget-audit" className="block text-sm font-medium">Limit per audit (US dollars)</label>
                <input id="budget-audit" inputMode="decimal" className={input} value={perAudit} onChange={(e) => { setPerAudit(e.target.value); setSaved(false); }} aria-invalid={budgetErrors.perAudit ? true : undefined} aria-describedby={budgetErrors.perAudit ? "budget-audit-err" : undefined} />
                {budgetErrors.perAudit ? <p id="budget-audit-err" className="max-w-xs text-sm text-security-rose-900">{budgetErrors.perAudit}</p> : null}
              </div>
              <div className="space-y-1">
                <label htmlFor="budget-org" className="block text-sm font-medium">Limit per month (US dollars)</label>
                <input id="budget-org" inputMode="decimal" className={input} value={perOrg} onChange={(e) => { setPerOrg(e.target.value); setSaved(false); }} aria-invalid={budgetErrors.perOrgMonthly ? true : undefined} aria-describedby={budgetErrors.perOrgMonthly ? "budget-org-err" : undefined} />
                {budgetErrors.perOrgMonthly ? <p id="budget-org-err" className="max-w-xs text-sm text-security-rose-900">{budgetErrors.perOrgMonthly}</p> : null}
              </div>
            </div>
          </section>

          <div className="space-y-2">
            <button
              type="button"
              onClick={onSave}
              disabled={save.isPending}
              className="min-h-[44px] rounded-lg bg-settings-cyan-700 px-5 text-sm font-medium text-white hover:bg-settings-cyan-900 focus:outline-none focus:ring-2 focus:ring-settings-cyan-700 focus:ring-offset-2 disabled:opacity-60"
            >
              {save.isPending ? "Saving..." : "Save AI settings"}
            </button>
            {formError ? <p role="alert" className="text-sm text-security-rose-900">{formError}</p> : null}
            {save.error ? <ErrorNotice title="Settings were not saved" error={save.error} /> : null}
            {saved && !save.error ? <p role="status" className="text-sm text-slate-800">Saved. Changes apply to new AI requests only.</p> : null}
          </div>

          <section className="space-y-3" aria-labelledby="usage-title">
            <h2 id="usage-title" className={h2}>Usage and cost</h2>
            {usage.isPending ? (
              <div role="status" aria-label="Loading AI usage" className="h-24 animate-pulse rounded-xl bg-settings-cyan-50" />
            ) : isAiDisabledError(usage.error) ? (
              <p className="text-sm text-slate-800">No usage is recorded while AI is switched off.</p>
            ) : usage.error || !usage.data ? (
              <ErrorNotice title="Could not load AI usage" error={usage.error} onRetry={() => void usage.refetch()} />
            ) : (
              <UsageSummary usage={usage.data} />
            )}
          </section>
        </>
      )}
    </div>
  );
}
