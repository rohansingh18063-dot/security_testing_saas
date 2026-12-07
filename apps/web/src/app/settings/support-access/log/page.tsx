"use client";

import Link from "next/link";
import { ActionLog } from "@/components/support-access/ActionLog";
import { PageFrame, QueryBoundary, Section } from "@/components/enterprise/ui";
import { useSupportActions } from "@/lib/enterprise/api";

export default function SupportAccessLogPage() {
  const actions = useSupportActions();
  return (
    <PageFrame
      path="/settings/support-access"
      title="Support access log"
      intro={
        <>
          <p>This page lists every action support staff did, or tried and were refused, using access you granted: when, who, and what.</p>
          <p className="mt-1">By default support has no access at all. Refused entries usually mean a grant had expired or did not cover that action.</p>
        </>
      }
    >
      <Section id="log" title="Every staff action">
        <QueryBoundary query={actions} label="support activity" forbiddenWhat="support activity (owners only)">{(a) => <ActionLog actions={a.actions} />}</QueryBoundary>
        <p className="text-xs text-slate-700">Shows the latest 100 entries.</p>
        <Link href="/settings/support-access" className="text-sm underline">Back to support access</Link>
      </Section>
    </PageFrame>
  );
}
