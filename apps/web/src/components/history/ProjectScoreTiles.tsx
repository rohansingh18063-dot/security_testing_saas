"use client";

import type { ProjectOverviewDto } from "@audit/shared";
import Link from "next/link";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useProjectOverview } from "@/lib/overview-api";

const READINESS: Record<string, string> = {
  not_ready: "Not ready: blocking problems were found or required checks did not run.",
  conditionally_ready: "Conditionally ready: review the open findings and any checks that did not run.",
  ready_assessed_scope: "No blocking issues found in the assessed scope. Checks that did not run are not covered.",
};

const SEVERITY_ORDER = ["critical", "high", "medium", "low", "info"] as const;
const SEVERITY_LABEL: Record<string, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low", info: "Info" };

const pct = (n: number) => `${Math.round(n * 100)}%`;

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-projects-teal-200 bg-white p-4">
      <dt className="text-xs text-projects-teal-900">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">{value}</dd>
      {note ? <p className="mt-1 text-xs text-slate-700">{note}</p> : null}
    </div>
  );
}

/** Real scores and open-findings counts for the project's latest audit (GET /projects/:id/overview). */
export default function ProjectScoreTiles({ projectId }: { projectId: string }) {
  const q = useProjectOverview(projectId);

  if (q.isPending) {
    return <div role="status" aria-label="Loading scores" className="h-24 animate-pulse rounded-xl bg-projects-teal-50" />;
  }
  if (q.error) {
    return <ErrorNotice title="Could not load scores" error={q.error} onRetry={() => void q.refetch()} />;
  }
  const o: ProjectOverviewDto = q.data;

  if (!o.latestAuditId || !o.scores) {
    return (
      <section aria-labelledby="scores-title" className="rounded-xl border border-dashed border-slate-400 bg-white p-4">
        <h2 id="scores-title" className="font-heading text-lg font-semibold">
          Scores
        </h2>
        <p className="mt-2 text-sm text-slate-700">
          {o.latestAuditId
            ? "The latest audit has no score yet. Scores appear when an audit finishes."
            : "No audit has finished for this project yet, so there is no score. A missing score does not mean the project is fine."}
        </p>
      </section>
    );
  }

  const s = o.scores;
  const open = SEVERITY_ORDER.map((sev) => [sev, o.openBySeverity[sev] ?? 0] as const);
  const openTotal = open.reduce((n, [, c]) => n + c, 0);

  return (
    <section aria-labelledby="scores-title" className="space-y-3">
      <h2 id="scores-title" className="font-heading text-lg font-semibold">
        Scores and open findings
      </h2>
      <dl className="grid gap-3 sm:grid-cols-3">
        <Tile
          label="Overall score"
          value={s.overall.score === null ? "Not scored" : String(Math.round(s.overall.score))}
          note={
            s.overall.score === null
              ? "Too little of the project was assessed to give a score."
              : s.overall.partial
                ? "Partial assessment: some required checks did not run."
                : undefined
          }
        />
        <Tile label="Coverage" value={pct(s.overall.coverage)} note="Share of planned checks that were assessed." />
        <Tile label="Open findings" value={String(openTotal)} note="Open, acknowledged or reopened." />
      </dl>
      <p className="text-sm text-slate-800">{READINESS[s.readiness] ?? "Readiness unknown."}</p>
      <ul aria-label="Open findings by severity" className="flex flex-wrap gap-2 text-sm">
        {open.map(([sev, count]) => (
          <li key={sev} className="rounded-full border border-slate-300 bg-white px-3 py-1">
            {SEVERITY_LABEL[sev]}: <span className="font-medium">{count}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm">
        <Link href={`/audits/${o.latestAuditId}`} className="font-medium text-projects-teal-700 underline">
          Open the latest audit
        </Link>
        {" · "}
        <Link href={`/findings?projectId=${encodeURIComponent(projectId)}`} className="font-medium text-projects-teal-700 underline">
          See all findings
        </Link>
      </p>
    </section>
  );
}
