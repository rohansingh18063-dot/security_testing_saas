"use client";

import type { ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { Stepper } from "./Stepper";
import { WizardProvider, useStepGuard, useWizard } from "./WizardProvider";

function Frame({ step, title, children }: { step: number; title: string; children: ReactNode }) {
  const { state } = useWizard();
  const allowed = useStepGuard(step);
  return (
    <div className="space-y-6">
      <PageHeader module="new-audit" trail={[{ label: "Audits" }, { label: "New audit" }]} />
      <WhatIsThisPage>
        <p>
          Start an audit in five steps: choose the source, choose which checks to run, review a plan that
          lists what will run and what will not (and why), grant any permissions, then confirm.
        </p>
      </WhatIsThisPage>
      <Stepper current={step} completed={state.completed} />
      <section aria-labelledby="wizard-step-title" className="space-y-4">
        <h2 id="wizard-step-title" className="font-heading text-xl font-semibold">
          {`Step ${step + 1} of 5: ${title}`}
        </h2>
        {allowed ? (
          children
        ) : (
          <div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-xl bg-audits-violet-50" />
        )}
      </section>
    </div>
  );
}

/** Wraps a wizard page: state provider, header, stepper and the redirect guard. `step` is 0-based. */
export function WizardShell({ step, title, children }: { step: number; title: string; children: ReactNode }) {
  return (
    <WizardProvider>
      <Frame step={step} title={title}>
        {children}
      </Frame>
    </WizardProvider>
  );
}

/** Shared button styles (44px target, visible focus). */
export const PRIMARY_BUTTON =
  "min-h-[44px] rounded-lg bg-audits-violet-700 px-5 text-sm font-semibold text-white hover:bg-audits-violet-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-audits-violet-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-700";
export const SECONDARY_BUTTON =
  "inline-flex min-h-[44px] items-center rounded-lg border border-slate-400 bg-white px-5 text-sm font-medium text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-audits-violet-700 focus-visible:ring-offset-2";
