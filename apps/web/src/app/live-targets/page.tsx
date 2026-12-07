"use client";

import Link from "next/link";
import { ActionHistory } from "@/components/live/ActionHistory";
import { GateBanners } from "@/components/live/GateBanners";
import { KillSwitchPanel } from "@/components/live/KillSwitchPanel";
import { OptInPanel } from "@/components/live/OptInPanel";
import { TargetCard } from "@/components/live/TargetCard";
import { TargetForm } from "@/components/live/TargetForm";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useLiveAuditLog, useLiveSettings, useLiveTargets } from "@/lib/live/api";

const h2 = "font-heading text-lg font-semibold";

export default function LiveTargetsPage() {
  const settings = useLiveSettings();
  const targets = useLiveTargets();
  const history = useLiveAuditLog();
  const list = targets.data?.targets ?? [];
  // Unknown settings read as off: add and verify stay disabled until the platform flag is known to be on.
  const featureEnabled = settings.data?.featureEnabled === true;

  return (
    <div className="space-y-6">
      <PageHeader
        module="performance"
        title="Live targets"
        trail={[{ label: "Performance Center", href: "/performance" }, { label: "Live targets" }]}
      />
      <WhatIsThisPage>
        <p>
          A live target is a running website you want us to measure, for example for speed or a basic security scan. Before any scan can touch
          a site, you must prove you control it, and you can stop everything at any time.
        </p>
        <p className="mt-2">
          Live scanning is switched off by default and sends real traffic to the sites you add. Sites on private or internal networks are never
          scanned. The limits shown are fixed ceilings that cannot be raised from this page. Owners manage sites and the agreement; any member can
          use the emergency stop.
        </p>
      </WhatIsThisPage>

      {settings.isPending ? (
        <div role="status" aria-label="Loading live scan settings" className="h-24 animate-pulse rounded-xl bg-performance-amber-50" />
      ) : settings.error ? (
        <>
          <ErrorNotice title="Could not load live scan settings" error={settings.error} onRetry={() => void settings.refetch()} />
          <GateBanners settings={undefined} />
        </>
      ) : (
        <>
          <GateBanners settings={settings.data} targets={list} />
          <OptInPanel settings={settings.data} />
          <KillSwitchPanel settings={settings.data} />
        </>
      )}

      <section aria-labelledby="add-title" className="space-y-3">
        <h2 id="add-title" className={h2}>
          Add a site
        </h2>
        <TargetForm featureEnabled={featureEnabled} />
      </section>

      <section aria-labelledby="sites-title" className="space-y-3">
        <h2 id="sites-title" className={h2}>
          Your sites
        </h2>
        {targets.isPending ? (
          <div role="status" aria-label="Loading sites" className="h-24 animate-pulse rounded-xl bg-performance-amber-50" />
        ) : targets.error ? (
          <ErrorNotice title="Could not load your sites" error={targets.error} onRetry={() => void targets.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState title="No sites yet" description="Add a site above. Nothing is scanned until it is verified and live scanning is on." />
        ) : (
          <div className="space-y-4">
            {list.map((t) => (
              <TargetCard key={t.id} target={t} featureEnabled={featureEnabled} />
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="history-title" className="space-y-3">
        <h2 id="history-title" className={h2}>
          History of live actions
        </h2>
        {history.isPending ? (
          <div role="status" aria-label="Loading history" className="h-16 animate-pulse rounded-xl bg-performance-amber-50" />
        ) : history.error ? (
          <ErrorNotice title="Could not load the history" error={history.error} onRetry={() => void history.refetch()} />
        ) : (
          <ActionHistory entries={history.data.entries} />
        )}
      </section>

      <p className="text-sm">
        <Link href="/performance" className="text-performance-amber-700 underline">
          Back to the Performance Center
        </Link>
      </p>
    </div>
  );
}
