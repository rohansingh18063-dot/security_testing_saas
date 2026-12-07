"use client";

import type { SecurityModuleProjectDto } from "@audit/shared";
import Link from "next/link";
import { ErrorNotice } from "../../projects/ErrorNotice";
import { useSecurityAppsec, useSecurityInfrastructure } from "@/lib/security-modules-api";

const linkCls =
  "inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2";

/** Only a completed check (passed or failed) counts as assessed; anything else is "not assessed". */
function summarise(projects: readonly SecurityModuleProjectDto[]) {
  let assessed = 0;
  let findings = 0;
  let withoutAudit = 0;
  for (const p of projects) {
    if (!p.auditId) {
      withoutAudit += 1;
      continue;
    }
    if (p.checks.some((c) => c.outcome === "passed" || c.outcome === "failed")) {
      assessed += 1;
      findings += p.summary.total;
    }
  }
  return { assessed, findings, withoutAudit, total: projects.length };
}

/** Honest hub summary for Application code (appsec) or Infrastructure; counts cover assessed projects only. */
export function ModuleHubCard({ kind }: { kind: "appsec" | "infrastructure" }) {
  const appsec = useSecurityAppsec(null, kind === "appsec");
  const infra = useSecurityInfrastructure(null, kind === "infrastructure");
  const q = kind === "appsec" ? appsec : infra;
  const title = kind === "appsec" ? "Application code" : "Infrastructure";
  const href = kind === "appsec" ? "/security/appsec" : "/security/infrastructure";
  const id = `hub-${kind}-title`;

  return (
    <section aria-labelledby={id} className="space-y-3 rounded-xl border border-security-rose-200 bg-white p-4">
      <h2 id={id} className="font-heading text-lg font-semibold">
        {title}
      </h2>
      {q.isPending ? (
        <div role="status" aria-label={`Loading ${title} summary`} className="h-16 animate-pulse rounded-lg bg-security-rose-50" />
      ) : q.error ? (
        <ErrorNotice title={`Could not load the ${title} summary`} error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.projects.length === 0 ? (
        <p className="text-sm text-slate-700">No projects yet. Create a project and run an audit to check {title.toLowerCase()}.</p>
      ) : (
        (() => {
          const s = summarise(q.data.projects);
          return (
            <>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg bg-security-rose-50 p-3">
                  <dt className="text-xs text-security-rose-900">Projects with a completed check</dt>
                  <dd className="text-2xl font-semibold text-security-rose-900">{s.assessed}</dd>
                </div>
                <div className="rounded-lg bg-security-rose-50 p-3">
                  <dt className="text-xs text-security-rose-900">Findings in assessed projects</dt>
                  <dd className="text-2xl font-semibold text-security-rose-900">{s.findings}</dd>
                </div>
                <div className="rounded-lg bg-security-rose-50 p-3">
                  <dt className="text-xs text-security-rose-900">Projects with no audit yet</dt>
                  <dd className="text-2xl font-semibold text-security-rose-900">{s.withoutAudit}</dd>
                </div>
              </dl>
              <p className="text-xs text-slate-600">
                Counts cover projects where the check ran to the end. A check that did not run is not counted as passed.
              </p>
            </>
          );
        })()
      )}
      <Link href={href} className={linkCls}>
        Open {title}
      </Link>
    </section>
  );
}
