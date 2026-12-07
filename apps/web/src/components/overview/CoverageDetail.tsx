"use client";

import Link from "next/link";
import { OutcomeBadge } from "@/components/OutcomeBadge";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useAuditCoverage } from "@/lib/overview-api";
import { fixLinkForReason, pct, toOutcome } from "./format";

/** Check-by-check coverage of one audit (GET /v1/audits/:id/coverage). */
export function CoverageDetail({ auditId }: { auditId: string }) {
  const q = useAuditCoverage(auditId);
  if (q.isPending) {
    return <div role="status" aria-label="Loading coverage" className="h-32 animate-pulse rounded-xl bg-overview-blue-50" />;
  }
  if (q.error) return <ErrorNotice title="Could not load coverage for this audit" error={q.error} onRetry={() => void q.refetch()} />;
  const c = q.data;
  return (
    <div className="space-y-3">
      <p className="text-sm">
        Overall coverage <strong>{pct(c.overallCoverage)}</strong>
        {c.partial ? " (partial assessment: at least one mandatory check was not assessed)" : ""}.
      </p>
      {c.modules.length === 0 ? (
        <p className="text-sm text-slate-700">This audit has no planned checks recorded.</p>
      ) : (
        c.modules.map((m) => (
          <div key={m.moduleId} className="space-y-1 rounded-lg border border-slate-200 p-3">
            <h3 className="text-sm font-semibold">
              {m.name} <span className="font-normal text-slate-600">- {pct(m.coverage)} assessed</span>
            </h3>
            <ul className="divide-y divide-slate-200">
              {m.checks.map((k) => {
                const fix = k.reasonCode ? fixLinkForReason(k.reasonCode) : null;
                return (
                  <li key={k.checkId} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                    <OutcomeBadge outcome={toOutcome(k.outcome)} reason={k.reasonCode ?? undefined} />
                    <span className="font-medium">{k.name}</span>
                    {k.mandatory ? <span className="text-xs text-slate-600">(mandatory)</span> : null}
                    {k.reason ? <span className="text-slate-700">{k.reason}</span> : null}
                    {fix ? (
                      <Link href={fix.href} className="font-medium text-overview-blue-700 underline">
                        {fix.label}
                      </Link>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      )}
    </div>
  );
}
