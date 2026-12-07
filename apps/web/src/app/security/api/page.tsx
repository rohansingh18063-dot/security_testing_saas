"use client";

import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { CheckList } from "@/components/security/api-db/CheckList";
import { EndpointTable } from "@/components/security/api-db/EndpointTable";
import { ModuleFindings } from "@/components/security/api-db/ModuleFindings";
import { ProjectPicker } from "@/components/security/api-db/ProjectPicker";
import { inventoryView, summariseInventory } from "@/components/security/api-db/format";
import { SecurityTabs } from "@/components/security/SecurityTabs";
import { useSecurityApiInventory } from "@/lib/api-db-api";
import { useProjects } from "@/lib/projects-api";

const linkBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2";
const h2 = "font-heading text-lg font-semibold";

export default function ApiInventoryPage() {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState<string>("");

  const inv = useSecurityApiInventory(projectId || null, projectId !== "");
  const project = inv.data?.projects.find((p) => p.projectId === projectId) ?? inv.data?.projects[0];
  const view = project ? inventoryView(project) : null;
  const summary = project?.inventory ? summariseInventory(project.inventory.endpoints) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        module="security"
        title="API"
        trail={[{ label: "Security Center", href: "/security" }, { label: "API" }]}
      />
      <WhatIsThisPage>
        <p>
          This page lists the web addresses (routes) your code exposes, for example GET /users or POST
          /orders, with the file and line where each is defined. It is a map of what exists, so you can
          check that every route is meant to be there.
        </p>
        <p className="mt-2">
          Routes are read from the code without running it. Frameworks we read: Express, Fastify, NestJS,
          Next.js route files, Flask and FastAPI. Routes built in ways we cannot read are missing from the
          list, so the list may be incomplete. The authentication column is a guess from the code, not a
          test of your running service. Audits list routes only when the API discovery module is selected in
          the New audit wizard.
        </p>
      </WhatIsThisPage>
      <SecurityTabs current="api" />

      {projects.isPending ? (
        <div role="status" aria-label="Loading projects" className="h-24 animate-pulse rounded-xl bg-security-rose-50" />
      ) : projects.error ? (
        <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No project yet"
          description="Create a project and upload a ZIP, then run an audit with the API discovery module."
          action={<Link href="/projects/new" className={linkBtn}>Create a project</Link>}
        />
      ) : (
        <>
          <ProjectPicker id="api-project" projects={list} value={projectId} onChange={setProjectId} />

          {inv.isPending ? (
            <div role="status" aria-label="Loading API results" className="h-32 animate-pulse rounded-xl bg-security-rose-50" />
          ) : inv.error ? (
            <ErrorNotice title="Could not load API results" error={inv.error} onRetry={() => void inv.refetch()} />
          ) : !project || !view || view.kind === "no_audit" ? (
            <EmptyState
              title="Run an audit to list your routes"
              description="No finished audit has looked at this project's API yet."
              action={<Link href="/audits/new" className={linkBtn}>Start an audit</Link>}
            />
          ) : (
            <div className="space-y-8">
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

              <CheckList checks={project.checks} expected={[{ id: "api_inventory", name: "API route inventory" }]} />

              {view.kind === "not_checked" ? (
                <div className="space-y-3">
                  <p className="text-sm text-slate-700">
                    {view.outcome === "not_applicable"
                      ? "Not applicable: this project has no web routes we can detect."
                      : view.outcome === "error"
                        ? "The route scan failed, so no list is shown and nothing is claimed."
                        : "No routes were listed. Either API discovery was not selected for the latest audit, or the framework is not one we can read yet. Not assessed is not the same as passed."}
                  </p>
                  <Link href="/audits/new" className={linkBtn}>Start an audit</Link>
                </div>
              ) : view.kind === "empty" ? (
                <section aria-label="Result" className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="font-semibold">No routes found in the files we could read</p>
                  <p className="text-sm text-slate-700">
                    This does not mean the project has no API. Routes defined in ways we cannot read, or in
                    files outside the upload, are not listed.
                  </p>
                </section>
              ) : project.inventory && project.auditId ? (
                <>
                  <section aria-labelledby="api-summary-title" className="space-y-2">
                    <h2 id="api-summary-title" className={h2}>Summary</h2>
                    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="rounded-xl border border-security-rose-200 bg-security-rose-50 p-4">
                        <dt className="text-sm text-security-rose-900">Routes found</dt>
                        <dd className="text-2xl font-semibold">{project.inventory.total}</dd>
                      </div>
                      <div className="rounded-xl border border-security-rose-200 bg-security-rose-50 p-4">
                        <dt className="text-sm text-security-rose-900">Frameworks read</dt>
                        <dd className="text-sm font-medium">
                          {project.inventory.frameworks.length > 0 ? project.inventory.frameworks.join(", ") : "None"}
                        </dd>
                      </div>
                      <div className="rounded-xl border border-security-rose-200 bg-security-rose-50 p-4">
                        <dt className="text-sm text-security-rose-900">Change data, no auth middleware detected (heuristic)</dt>
                        <dd className="text-2xl font-semibold">{summary?.needsReview ?? 0}</dd>
                      </div>
                    </dl>
                  </section>

                  <section aria-labelledby="api-list-title" className="space-y-2">
                    <h2 id="api-list-title" className={h2}>Routes ({project.inventory.total})</h2>
                    <EndpointTable
                      auditId={project.auditId}
                      endpoints={project.inventory.endpoints}
                      total={project.inventory.total}
                      truncated={project.inventory.truncated}
                    />
                  </section>
                </>
              ) : null}

              {project.auditId ? (
                <section aria-labelledby="api-findings-title" className="space-y-2">
                  <h2 id="api-findings-title" className={h2}>Findings from the API module</h2>
                  <p className="text-sm text-slate-700">
                    These come from reading the code, not from calling your service. Each is a prompt to check,
                    not proof of a problem.
                  </p>
                  <ModuleFindings
                    auditId={project.auditId}
                    moduleId="03"
                    caption="Findings of the API discovery module"
                    emptyText="No issues found in assessed scope. That covers only the routes listed above and only the checks this module runs; it does not mean the API is secure."
                  />
                </section>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}
