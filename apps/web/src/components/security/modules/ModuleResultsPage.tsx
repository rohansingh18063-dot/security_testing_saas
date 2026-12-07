"use client";

import type { FindingDto, SecurityModuleResponse } from "@audit/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { SecurityTabs } from "@/components/security/SecurityTabs";
import { useProjects } from "@/lib/projects-api";
import { GroupedFindings } from "./GroupedFindings";
import { ModuleChecks } from "./ModuleChecks";
import { moduleBody, type FindingGroup } from "./module-view";

const linkBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2";

export interface ModuleResultsConfig {
  /** Used for element ids. */
  slug: string;
  checkId: string;
  checkName: string;
  /** "Application code" / "Infrastructure" in sentences. */
  areaLabel: string;
  moduleName: string;
  groupHeading: string;
  groupFindings: (findings: readonly FindingDto[]) => FindingGroup[];
  /** Shown when the module ran and found nothing. Must say "assessed scope"; never "secure". */
  cleanText: string;
  /** Shown when the module does not apply to the project's files. */
  notApplicableText: string;
  /** Extra note under the results, e.g. the starter-rules note. */
  note: ReactNode;
}

/** Shared body of the AppSec and Infrastructure pages: project picker, checks, honest states, grouped findings. */
export function ModuleResultsPage({
  config,
  useResults,
}: {
  config: ModuleResultsConfig;
  useResults: (projectId: string | null, enabled: boolean) => UseQueryResult<SecurityModuleResponse>;
}) {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState<string>("");

  // Default to the first project; also recover if the chosen one disappears.
  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === projectId)) setProjectId(list[0]!.id);
  }, [list, projectId]);

  const results = useResults(projectId || null, projectId !== "");
  const project = results.data?.projects.find((p) => p.projectId === projectId) ?? results.data?.projects[0];
  const body = project ? moduleBody(project, config.checkId) : null;
  const selectId = `${config.slug}-project`;

  return (
    <>
      <SecurityTabs current={config.slug === "infra" ?"infrastructure" : "appsec"} />

      {projects.isPending ? (
        <div role="status" aria-label="Loading projects" className="h-24 animate-pulse rounded-xl bg-security-rose-50" />
      ) : projects.error ? (
        <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No project yet"
          description={`Create a project and upload a ZIP, then run an audit with the ${config.moduleName} module.`}
          action={<Link href="/projects/new" className={linkBtn}>Create a project</Link>}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={selectId} className="text-sm font-medium">
              Project
            </label>
            <select
              id={selectId}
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

          {results.isPending ? (
            <div role="status" aria-label={`Loading ${config.areaLabel} results`} className="h-32 animate-pulse rounded-xl bg-security-rose-50" />
          ) : results.error ? (
            <ErrorNotice title={`Could not load ${config.areaLabel} results`} error={results.error} onRetry={() => void results.refetch()} />
          ) : !project || !body || body.kind === "no_audit" ? (
            <EmptyState
              title={`Run an audit to check ${config.areaLabel}`}
              description={`No finished audit has checked this project with the ${config.moduleName} module yet.`}
              action={<Link href="/audits/new" className={linkBtn}>Start an audit</Link>}
            />
          ) : (
            <div className="space-y-6">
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

              <ModuleChecks checks={project.checks} expected={[{ checkId: config.checkId, name: config.checkName }]} />

              {body.kind === "clean" ? (
                <section aria-label="Result" className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="font-semibold">{config.cleanText}</p>
                  <p className="text-sm text-slate-700">
                    This is not a guarantee. It only covers the files and rules checked in this audit.
                  </p>
                </section>
              ) : null}

              {body.kind === "not_applicable" ? (
                <p className="text-sm text-slate-700">{config.notApplicableText}</p>
              ) : null}

              {body.kind === "not_checked" ? (
                <p className="text-sm text-slate-700">
                  No findings are shown because this check did not run to the end. Not assessed is not the same as passed.
                </p>
              ) : null}

              {body.kind === "findings" ? (
                <section aria-labelledby="findings-title" className="space-y-3">
                  <h2 id="findings-title" className="font-heading text-lg font-semibold">
                    Findings ({body.count})
                  </h2>
                  {project.findings.length > 0 ? (
                    <GroupedFindings
                      groups={config.groupFindings(project.findings)}
                      bySeverity={project.summary.bySeverity}
                      groupHeading={config.groupHeading}
                    />
                  ) : (
                    <p className="text-sm text-slate-700">The findings could not be listed. Reload the page to try again.</p>
                  )}
                </section>
              ) : null}

              <div className="text-sm text-slate-700">{config.note}</div>
            </div>
          )}
        </>
      )}
    </>
  );
}
