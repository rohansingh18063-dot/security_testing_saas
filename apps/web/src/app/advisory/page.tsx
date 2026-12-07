"use client";

import Link from "next/link";
import { OutcomeBadge } from "@/components/OutcomeBadge";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { AdvisoryBanner } from "@/components/advisory/AdvisoryBanner";
import { ProjectGate } from "@/components/advisory/ProjectGate";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useAdvisoryOverview } from "@/lib/advisory/advisory-api";
import { cardLine } from "@/lib/advisory/hub";
import type { AdvisoryOverviewDto } from "@/lib/advisory/types";

const CARDS = [
  { moduleId: "14", href: "/advisory/business-logic", title: "Business logic hypotheses", text: "Questions about how your product is meant to behave, each tied to code." },
  { moduleId: "17", href: "/advisory/backup", title: "Backup evidence", text: "A checklist where you record evidence that backups and restores are handled." },
  { moduleId: "18", href: "/advisory/privacy", title: "Privacy evidence", text: "A checklist of privacy evidence. Needs legal review." },
] as const;

function Card({ card, o }: { card: (typeof CARDS)[number]; o: AdvisoryOverviewDto }) {
  const line = cardLine(card.moduleId, o);
  return (
    <li className="space-y-2 rounded-xl border border-architecture-indigo-200 bg-architecture-indigo-50 p-4 text-architecture-indigo-900">
      <h2 className="font-heading text-lg font-semibold">{card.title}</h2>
      <p className="text-sm">{card.text}</p>
      {line.assessed ? <p className="text-sm">{line.text}</p> : <OutcomeBadge outcome="not_assessed" reason="no_evidence_recorded" />}
      <Link
        href={card.href}
        className="inline-flex min-h-[44px] items-center rounded-lg bg-architecture-indigo-700 px-4 text-sm font-medium text-white hover:bg-architecture-indigo-900 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700 focus:ring-offset-2"
      >
        Open
      </Link>
    </li>
  );
}

function Hub({ projectId }: { projectId: string }) {
  const s = useAdvisoryOverview(projectId);
  if (s.isPending) return <div role="status" aria-label="Loading advisory summary" className="h-32 animate-pulse rounded-xl bg-slate-100" />;
  if (s.error) return <ErrorNotice title="Could not load the advisory summary" error={s.error} onRetry={() => void s.refetch()} />;
  return (
    <ul className="grid gap-4 md:grid-cols-3">
      {CARDS.map((c) => (
        <Card key={c.moduleId} card={c} o={s.data} />
      ))}
    </ul>
  );
}

export default function AdvisoryHubPage() {
  return (
    <div className="space-y-6">
      <PageHeader module="architecture" title="Advisory" trail={[{ label: "Advisory" }]} />
      <WhatIsThisPage>
        <p>
          Some things a scanner cannot decide for you: how your business rules should work, whether backups really restore, and how you
          handle personal data. These areas give you prompts and a place to record evidence.
        </p>
        <p className="mt-2">They are advisory. They never show a passed result and never change your audit scores or findings.</p>
      </WhatIsThisPage>
      <AdvisoryBanner />
      <ProjectGate pickerId="advisory-project">{(projectId) => <Hub projectId={projectId} />}</ProjectGate>
    </div>
  );
}
