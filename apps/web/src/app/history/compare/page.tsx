"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { AuditStatusChip } from "@/components/audit/AuditStatusChip";
import CompareList from "@/components/history/CompareLists";
import ComparePicker from "@/components/history/ComparePicker";
import { compareHeadline, validateAuditPair } from "@/components/history/history-helpers";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { AUDITS_QUERY_KEY, listAudits } from "@/lib/audits-api";
import { useAuditCompare } from "@/lib/history-api";

function CompareContent() {
  const router = useRouter();
  const sp = useSearchParams();
  // The URL is the state, so a comparison can be linked and survives a reload.
  const baseParam = sp?.get("base") ?? "";
  const headParam = sp?.get("head") ?? "";

  const audits = useQuery({
    queryKey: [...AUDITS_QUERY_KEY, "list"],
    queryFn: ({ signal }) => listAudits(undefined, signal),
  });
  const all = useMemo(() => audits.data?.audits ?? [], [audits.data]);

  const setParams = (base: string, head: string) => {
    const q = new URLSearchParams();
    if (base) q.set("base", base);
    if (head) q.set("head", head);
    const s = q.toString();
    router.replace(s ? `/history/compare?${s}` : "/history/compare");
  };

  const wantsCompare = baseParam !== "" && headParam !== "";
  const pair = useMemo(() => validateAuditPair(baseParam, headParam, all), [baseParam, headParam, all]);
  const ready = audits.data !== undefined && pair.ok;
  const compare = useAuditCompare(ready && pair.ok ? pair.base.id : null, ready && pair.ok ? pair.head.id : null);
  const result = compare.data;

  return (
    <div className="space-y-6">
      <PageHeader module="history" title="Compare audits" trail={[{ label: "Audit History", href: "/history" }, { label: "Compare" }]} />
      <WhatIsThisPage>
        <p>
          Compare shows what changed between two finished audits of the same project. New means a finding
          appears in the later audit but not the earlier one. Resolved means it was in the earlier audit, is
          gone in the later one, and the module that finds it ran fully in the later audit. Came back means a
          finding that was marked resolved before has appeared again. If a module did not run in the later
          audit, its findings are never counted as resolved.
        </p>
      </WhatIsThisPage>

      {audits.isPending ? (
        <div role="status" aria-label="Loading audits" className="h-24 animate-pulse rounded-xl bg-audits-violet-50" />
      ) : audits.error ? (
        <ErrorNotice title="Could not load your audits" error={audits.error} onRetry={() => void audits.refetch()} />
      ) : all.length < 2 ? (
        <EmptyState
          title="Not enough audits to compare"
          description="You need at least two finished audits of the same project. Run another audit after changing your code."
          action={
            <Link href="/history" className="inline-flex min-h-[44px] items-center text-sm font-medium text-audits-violet-700 underline">
              Back to audit history
            </Link>
          }
        />
      ) : (
        <>
          <ComparePicker
            audits={all}
            baseId={baseParam}
            headId={headParam}
            onBase={(v) => setParams(v, headParam)}
            onHead={(v) => setParams(baseParam, v)}
          />

          {!wantsCompare ? (
            <p className="text-sm text-slate-700">Choose two audits above to see what changed.</p>
          ) : !pair.ok ? (
            <p role="alert" className="rounded-lg border border-performance-amber-200 bg-performance-amber-50 p-3 text-sm text-performance-amber-900">
              {pair.message}
            </p>
          ) : (
            <>
              {pair.swapped ? (
                <p role="note" className="text-sm text-slate-700">
                  The earlier audit was chosen as the later one, so we swapped them to read in time order.
                </p>
              ) : null}
              {compare.isPending ? (
                <div role="status" aria-label="Comparing audits" className="h-32 animate-pulse rounded-xl bg-audits-violet-50" />
              ) : compare.error ? (
                <ErrorNotice title="Could not compare these audits" error={compare.error} onRetry={() => void compare.refetch()} />
              ) : result ? (
                <div className="space-y-6">
                  <dl className="grid gap-3 sm:grid-cols-2">
                    {[
                      ["Earlier audit", result.base] as const,
                      ["Later audit", result.head] as const,
                    ].map(([name, a]) => (
                      <div key={name} className="rounded-xl border border-audits-violet-200 bg-white p-3">
                        <dt className="text-xs text-slate-600">{name}</dt>
                        <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                          <Link href={`/audits/${a.id}`} className="font-medium text-audits-violet-700 underline">
                            {a.projectName}, {formatDateTime(a.createdAt)}
                          </Link>
                          <AuditStatusChip status={a.status} />
                        </dd>
                      </div>
                    ))}
                  </dl>

                  <p className="text-base font-medium" aria-live="polite">
                    {compareHeadline({
                      newCount: result.new.length,
                      resolvedCount: result.resolved.length,
                      regressedCount: result.regressed.length,
                    })}
                    . {result.unchangedCount} unchanged.
                  </p>

                  <CompareList
                    id="cmp-new"
                    title="New findings"
                    explanation="Found in the later audit, not in the earlier one."
                    emptyText="No new findings in the assessed scope."
                    findings={result.new}
                    truncated={result.truncated && result.new.length >= 500}
                  />
                  <CompareList
                    id="cmp-regressed"
                    title="Came back"
                    explanation="Marked resolved earlier, and found again in the later audit."
                    emptyText="No findings came back."
                    findings={result.regressed}
                    truncated={result.truncated && result.regressed.length >= 500}
                  />
                  <CompareList
                    id="cmp-resolved"
                    title="Resolved findings"
                    explanation="In the earlier audit, gone in the later one, and the module ran fully in the later audit."
                    emptyText="No findings were confirmed resolved."
                    findings={result.resolved}
                    truncated={result.truncated && result.resolved.length >= 500}
                  />

                  <section aria-labelledby="cmp-coverage" className="space-y-2 rounded-xl border border-audits-violet-200 bg-white p-4">
                    <h2 id="cmp-coverage" className="font-heading text-lg font-semibold">
                      Coverage changes
                    </h2>
                    <p className="text-sm text-slate-700">
                      A module that was checked before but not now can hide findings, so read these first.
                    </p>
                    {result.coverageChanges.length === 0 ? (
                      <p className="text-sm text-slate-600">Every module has the same outcome in both audits.</p>
                    ) : (
                      <ul className="divide-y divide-slate-200 text-sm">
                        {result.coverageChanges.map((c) => (
                          <li key={c.moduleId} className="py-2">
                            <span className="font-medium">{c.name}</span>: {c.from.replace(/_/g, " ")} to {c.to.replace(/_/g, " ")}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
              ) : null}
            </>
          )}
        </>
      )}
    </div>
  );
}

export default function ComparePage() {
  // useSearchParams needs a Suspense boundary in the Next 15 app router.
  return (
    <Suspense fallback={<div role="status" aria-label="Loading" className="h-24 animate-pulse rounded-xl bg-audits-violet-50" />}>
      <CompareContent />
    </Suspense>
  );
}
