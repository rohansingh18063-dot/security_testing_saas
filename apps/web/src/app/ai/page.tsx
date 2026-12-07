"use client";

import Link from "next/link";
import { AiDisabledNotice } from "@/components/ai/AiDisabledNotice";
import { UsageSummary } from "@/components/ai/UsageSummary";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { tierInfo } from "@/lib/ai/tiers";
import { useAiSettings, useAiUsage } from "@/lib/ai/ai-api";
import { isAiDisabledError } from "@/lib/ai/errors";

const h2 = "font-heading text-lg font-semibold";

/** Read-only AI status hub: what is on, which tier, what it costs. Changes happen in /settings/ai. */
export default function AiHubPage() {
  const settings = useAiSettings();
  const usage = useAiUsage();

  return (
    <div className="space-y-6">
      <PageHeader module="settings" title="AI assistant" trail={[{ label: "AI assistant" }]} />
      <WhatIsThisPage>
        <p>
          AI can write plain-language explanations, suggest which findings may be false alarms and summarise an audit.
          Everything it writes is marked as AI-generated, points to evidence in your code, and is only a suggestion.
        </p>
        <p className="mt-2">
          The built-in checks decide severities, statuses and results. AI cannot change them, and instructions hidden in
          your code have no effect on them.
        </p>
      </WhatIsThisPage>

      {settings.isPending ? (
        <div role="status" aria-label="Loading AI status" className="h-24 animate-pulse rounded-xl bg-settings-cyan-50" />
      ) : isAiDisabledError(settings.error) ? (
        <AiDisabledNotice />
      ) : settings.error || !settings.data ? (
        <ErrorNotice title="Could not load AI status" error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <>
          {!settings.data.featureEnabled ? <AiDisabledNotice /> : null}
          <section aria-labelledby="ai-status-title" className="space-y-2 rounded-xl border border-settings-cyan-200 bg-settings-cyan-50 p-4 text-sm text-settings-cyan-900">
            <h2 id="ai-status-title" className={h2}>Your choice</h2>
            {settings.data.policyTier ? (
              <p>
                <span className="font-semibold">{tierInfo(settings.data.policyTier).title}.</span>{" "}
                {tierInfo(settings.data.policyTier).summary}
              </p>
            ) : (
              <p>No data-handling option is chosen, so AI does not run for your organisation.</p>
            )}
            <Link href="/settings/ai" className="inline-flex min-h-[44px] items-center text-settings-cyan-700 underline">
              Change AI settings
            </Link>
          </section>

          <section aria-labelledby="ai-usage-title" className="space-y-3">
            <h2 id="ai-usage-title" className={h2}>Usage and cost</h2>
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
