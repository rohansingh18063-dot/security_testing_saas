"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { DbFreshnessBadge } from "@/components/security/deps/DbFreshnessBadge";
import { DependencyChecks } from "@/components/security/deps/DependencyChecks";
import { DepsSummaryTiles } from "@/components/security/deps/DepsSummaryTiles";
import { InventoryTable } from "@/components/security/deps/InventoryTable";
import { LicenseSummary } from "@/components/security/deps/LicenseSummary";
import { SbomDownload } from "@/components/security/deps/SbomDownload";
import { UpgradePlan } from "@/components/security/deps/UpgradePlan";
import { VulnTable } from "@/components/security/deps/VulnTable";
import { depsView, toOutcome } from "@/components/security/deps/format";
import { SecurityTabs } from "@/components/security/SecurityTabs";
import { useProjects } from "@/lib/projects-api";
import { useSecurityDependencies } from "@/lib/security-api";

const linkBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2";

const h2 = "font-heading text-lg font-semibold";

export default function DependenciesPage() {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState<string>("");

  // Default to the first project; also recover if the chosen one disappears.
  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === projectId)) setProjectId(list[0]!.id);
  }, [list, projectId]);

  const deps = useSecurityDependencies(projectId || null, projectId !== "");
  const project = deps.data?.projects.find((p) => p.projectId === projectId) ?? deps.data?.projects[0];
  const view = project ? depsView(project) : null;
  const vulnCheck = project?.checks.find((c) => c.checkId === "known_vulnerabilities");
  const vulnOutcome = toOutcome(vulnCheck?.outcome);

  return (
    <div className="space-y-6">
      <PageHeader
        module="security"
        title="Dependencies"
        trail={[{ label: "Security Center", href: "/security" }, { label: "Dependencies" }]}
      />
      <WhatIsThisPage>
        <p>
          Dependencies are the libraries your project uses. Some have known security problems; this
          page lists them and shows how to upgrade.
        </p>
        <p className="mt-2">
          We read exact versions only from lockfiles (for example package-lock.json or
          requirements.txt). A project without a lockfile is not assessed. Audits check dependencies
          only when the Dependencies module is selected in the New audit wizard.
        </p>
      </WhatIsThisPage>
      <SecurityTabs current="dependencies" />

      {projects.isPending ? (
        <div role="status" aria-label="Loading projects" className="h-24 animate-pulse rounded-xl bg-security-rose-50" />
      ) : projects.error ? (
        <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No project yet"
          description="Create a project and upload a ZIP, then run an audit with the Dependencies module."
          action={<Link href="/projects/new" className={linkBtn}>Create a project</Link>}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="deps-project" className="text-sm font-medium">
              Project
            </label>
            <select
              id="deps-project"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              {list.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {deps.isPending ? (
            <div role="status" aria-label="Loading dependency results" className="h-32 animate-pulse rounded-xl bg-security-rose-50" />
          ) : deps.error ? (
            <ErrorNotice title="Could not load dependency results" error={deps.error} onRetry={() => void deps.refetch()} />
          ) : !project || !view || view.kind === "no_audit" ? (
            <EmptyState
              title="Run an audit to check dependencies"
              description="No finished audit has checked this project's dependencies yet."
              action={<Link href="/audits/new" className={linkBtn}>Start an audit</Link>}
            />
          ) : view.kind === "not_run" ? (
            <div className="space-y-4">
              <DependencyChecks project={project} />
              <p className="text-sm text-slate-700">
                {view.outcome === "not_applicable"
                  ? "Not applicable: no dependency manifests were found in this project."
                  : view.outcome === "error"
                    ? "The dependency scan failed, so no result is claimed."
                    : "The latest audit has no dependency results. Select the Dependencies module in the New audit wizard. Not assessed is not the same as passed."}
              </p>
              <Link href="/audits/new" className={linkBtn}>Start an audit</Link>
            </div>
          ) : (
            <div className="space-y-8">
              <div className="space-y-2">
                {project.auditFinishedAt ? (
                  <p className="text-sm text-slate-600">
                    Latest audit finished {formatDateTime(project.auditFinishedAt)}.{" "}
                    {project.auditId ? (
                      <Link href={`/audits/${project.auditId}`} className="text-security-rose-700 underline">
                        View audit
                      </Link>
                    ) : null}
                  </p>
                ) : null}
                <DbFreshnessBadge db={project.db} />
              </div>

              <DependencyChecks project={project} />
              <DepsSummaryTiles project={project} />

              <section aria-labelledby="vulns-title" className="space-y-2">
                <h2 id="vulns-title" className={h2}>
                  Known problems ({project.vulnerabilities.total})
                </h2>
                {project.vulnerabilities.items.length > 0 ? (
                  <VulnTable items={project.vulnerabilities.items} total={project.vulnerabilities.total} />
                ) : vulnOutcome === "passed" ? (
                  <section aria-label="Result" className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <p className="font-semibold">No known vulnerabilities in the packages we assessed</p>
                    <p className="text-sm text-slate-700">
                      {project.db?.updatedAt
                        ? `Checked against the vulnerability database of ${formatDateTime(project.db.updatedAt)}. `
                        : "The database date is unknown. "}
                      This does not mean the project is secure or up to date. New problems are found every day.
                    </p>
                  </section>
                ) : vulnOutcome === "failed" ? (
                  <p className="text-sm text-slate-700">The problems could not be listed. Reload the page to try again.</p>
                ) : (
                  <p className="text-sm text-slate-700">
                    No problems are listed because the packages were not fully checked. Not assessed is not the same as passed.
                  </p>
                )}
              </section>

              <section aria-labelledby="upgrade-title" className="space-y-2">
                <h2 id="upgrade-title" className={h2}>Upgrade plan</h2>
                <UpgradePlan plan={project.upgradePlan} />
              </section>

              <section aria-labelledby="licences-title" className="space-y-2">
                <h2 id="licences-title" className={h2}>Licences</h2>
                <LicenseSummary licenses={project.licenses} />
              </section>

              {project.auditId ? (
                <>
                  <section aria-labelledby="sbom-title" className="space-y-2">
                    <h2 id="sbom-title" className={h2}>SBOM</h2>
                    <SbomDownload auditId={project.auditId} sbom={project.sbom} />
                  </section>

                  <section aria-labelledby="inventory-title" className="space-y-2">
                    <h2 id="inventory-title" className={h2}>All packages ({project.inventory.total})</h2>
                    <InventoryTable auditId={project.auditId} ecosystems={Object.keys(project.inventory.byEcosystem)} />
                  </section>
                </>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}
