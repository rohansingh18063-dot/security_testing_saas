"use client";

import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { AdvisoryBanner, Disclaimer } from "@/components/advisory/AdvisoryBanner";
import { BusinessRulesForm } from "@/components/advisory/BusinessRulesForm";
import { HypothesisList } from "@/components/advisory/HypothesisList";
import { ProjectGate } from "@/components/advisory/ProjectGate";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useAdvisoryOverview, useReviewHypothesis, useSaveBusinessRules } from "@/lib/advisory/advisory-api";

function Body({ projectId }: { projectId: string }) {
  const o = useAdvisoryOverview(projectId);
  const review = useReviewHypothesis(projectId);
  const rules = useSaveBusinessRules(projectId);
  if (o.isPending) return <div role="status" aria-label="Loading hypotheses" className="h-32 animate-pulse rounded-xl bg-slate-100" />;
  if (o.error) return <ErrorNotice title="Could not load hypotheses" error={o.error} onRetry={() => void o.refetch()} />;
  const d = o.data;
  return (
    <div className="space-y-6">
      <BusinessRulesForm
        key={d.businessRules?.version ?? 0}
        current={d.businessRules}
        busy={rules.isPending}
        error={rules.error}
        onSave={async (t) => {
          await rules.mutateAsync(t);
        }}
      />
      <Disclaimer text={d.disclaimers.hypothesis} />
      {d.hypotheses.length === 0 ? (
        <EmptyState
          title="No hypotheses yet"
          description="Hypotheses appear after an audit that includes the Business logic module. An empty list is not a statement that your logic is correct."
          action={
            <Link href="/audits/new" className="inline-flex min-h-[44px] items-center rounded-lg bg-architecture-indigo-700 px-4 text-sm font-medium text-white hover:bg-architecture-indigo-900">
              Start an audit
            </Link>
          }
        />
      ) : (
        <>
          {review.error ? <ErrorNotice title="Could not save the review" error={review.error} /> : null}
          <HypothesisList items={d.hypotheses} busy={review.isPending} onReview={(id, body) => review.mutate({ id, body })} />
        </>
      )}
    </div>
  );
}

export default function BusinessLogicPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        module="architecture"
        title="Business logic hypotheses"
        trail={[{ label: "Advisory", href: "/advisory" }, { label: "Business logic" }]}
      />
      <WhatIsThisPage>
        <p>
          A hypothesis is a question such as: can a user change the price of an order after it is placed? We point at the code that
          makes us ask. Only you know how your product is meant to work, so only you can say whether it is a problem.
        </p>
      </WhatIsThisPage>
      <AdvisoryBanner />
      <ProjectGate pickerId="bl-project">{(projectId) => <Body projectId={projectId} />}</ProjectGate>
    </div>
  );
}
