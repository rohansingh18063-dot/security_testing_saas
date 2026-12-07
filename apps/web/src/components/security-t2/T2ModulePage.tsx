"use client";

import type { FindingSummaryDto, T2ModuleScopeProjectDto } from "@audit/shared";
import { scrubText } from "@audit/shared";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { EmptyState } from "@/components/EmptyState";
import { OutcomeBadge } from "@/components/OutcomeBadge";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { AiLabel } from "@/components/ai/AiLabel";
import { StatusChip } from "@/components/findings/StatusChip";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { SeverityChip } from "@/components/security/deps/SeverityChip";
import { SecurityTabs } from "@/components/security/SecurityTabs";
import { useProjects } from "@/lib/projects-api";
import { useT2Findings, useT2Scope } from "@/lib/security-t2/api";
import { TestInventory } from "./TestInventory";
import { aiNote, coverageLine, t2Body, t2Outcome, t2ReasonText } from "./view";

const linkBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2";

export interface T2PageConfig {
  moduleId: "02" | "11" | "19" | "20" | "12";
  slug: string;
  title: string;
  moduleName: string;
  areaLabel: string;
  /** Check ids that decide whether the module is clean (all mandatory rule checks). */
  checkIds: readonly string[];
  intro: ReactNode;
  limitations: ReactNode;
  /** Module 12 only. */
  showInventory?: boolean;
}

function sortFindings(list: readonly FindingSummaryDto[]): FindingSummaryDto[] {
  const rank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  return [...list].sort(
    (a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9) || (a.filePath ?? "").localeCompare(b.filePath ?? "") || (a.line ?? 0) - (b.line ?? 0),
  );
}

function FindingsTable({ findings }: { findings: readonly FindingSummaryDto[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-security-rose-200">
      <table className="w-full min-w-[760px] text-left text-sm">
        <caption className="sr-only">Findings for this module</caption>
        <thead className="bg-security-rose-50 text-security-rose-900">
          <tr>
            <th scope="col" className="px-4 py-3 font-semibold">Severity</th>
            <th scope="col" className="px-4 py-3 font-semibold">Status</th>
            <th scope="col" className="px-4 py-3 font-semibold">What was found</th>
            <th scope="col" className="px-4 py-3 font-semibold">File and line</th>
            <th scope="col" className="px-4 py-3 font-semibold">Evidence</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {sortFindings(findings).map((f) => (
            <tr key={f.id}>
              <td className="px-4 py-3 align-top"><SeverityChip severity={f.severity} /></td>
              <td className="px-4 py-3 align-top"><StatusChip status={f.status} hasEvidence={false} /></td>
              <td className="px-4 py-3 align-top">
                <p className="font-medium">{scrubText(f.title)}</p>
                <p className="text-xs text-slate-600">
                  Confidence: {f.confidence}. Rule <span className="font-mono">{scrubText(f.ruleId)}</span>
                </p>
              </td>
              <td className="px-4 py-3 align-top font-mono text-xs break-all">
                {f.filePath ? (f.line !== null ? `${f.filePath}:${f.line}` : f.filePath) : "Unknown file"}
              </td>
              <td className="px-4 py-3 align-top">
                <Link href={`/findings/${encodeURIComponent(f.id)}`} className="text-security-rose-700 underline">
                  View finding
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProjectBody({ config, project }: { config: T2PageConfig; project: T2ModuleScopeProjectDto }) {
  const findings = useT2Findings(config.moduleId, project.projectId, project.auditId !== null);
  const listed = findings.data ? findings.data.findings.length : null;
  const total = findings.data ? Math.max(findings.data.total, findings.data.findings.length) : null;
  const body = t2Body(project, config.checkIds, total);
  const ai = aiNote(project.aiStatus);

  return (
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

      <section aria-labelledby={`${config.slug}-coverage`} className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <h2 id={`${config.slug}-coverage`} className="font-heading text-base font-semibold">Coverage</h2>
        <p className="text-sm text-slate-800">{coverageLine(project)}</p>
        <p className="text-sm text-slate-700">{project.scopeStatement}</p>
        {project.unassessedLanguages.length > 0 ? (
          <p className="text-sm text-slate-700">
            Code in the languages not assessed was not checked. This is not a pass for that code.
          </p>
        ) : null}
      </section>

      <section aria-labelledby={`${config.slug}-checks`} className="space-y-2">
        <h2 id={`${config.slug}-checks`} className="font-heading text-lg font-semibold">Checks</h2>
        <ul className="divide-y divide-slate-200 rounded-xl border border-security-rose-200">
          {project.checks.map((c) => (
            <li key={c.checkId} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div>
                <p className="font-medium">{c.name}{c.mandatory ? "" : " (optional)"}</p>
                {t2ReasonText(c) ? <p className="text-sm text-slate-700">{t2ReasonText(c)}</p> : null}
              </div>
              <OutcomeBadge outcome={t2Outcome(c)} reason={c.reasonCode ?? undefined} />
            </li>
          ))}
        </ul>
      </section>

      {config.showInventory ? <TestInventory inventory={project.testInventory} assessed={project.auditId !== null} /> : null}

      {body.kind === "clean" ? (
        <section aria-label="Result" className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p className="font-semibold">No issues found in the assessed scope</p>
          <p className="text-sm text-slate-700">
            This is not a guarantee. It only covers the languages and rules listed under Coverage.
          </p>
        </section>
      ) : null}
      {body.kind === "not_applicable" ? (
        <p className="text-sm text-slate-700">
          The rules for this module had nothing to check in this project. This is not a pass.
        </p>
      ) : null}
      {body.kind === "not_checked" ? (
        <p className="text-sm text-slate-700">
          No findings are shown because this check did not run to the end. Not assessed is not the same as passed.
        </p>
      ) : null}

      {project.auditId !== null ? (
        <section aria-labelledby={`${config.slug}-findings`} className="space-y-3">
          <h2 id={`${config.slug}-findings`} className="font-heading text-lg font-semibold">
            Findings{total !== null ? ` (${total})` : ""}
          </h2>
          {findings.isPending ? (
            <div role="status" aria-label="Loading findings" className="h-16 animate-pulse rounded-xl bg-security-rose-50" />
          ) : findings.error ? (
            <ErrorNotice title="Could not load findings" error={findings.error} onRetry={() => void findings.refetch()} />
          ) : listed === 0 ? (
            <p className="text-sm text-slate-700">
              {body.kind === "findings"
                ? "The findings could not be listed. Reload the page to try again."
                : "No findings are recorded for this module in the latest audit."}
            </p>
          ) : (
            <>
              <FindingsTable findings={findings.data!.findings} />
              {project.hypothesisCount > 0 ? (
                <p className="text-sm text-slate-700">
                  {project.hypothesisCount} of the findings are pattern-based leads to review, not confirmed problems.
                </p>
              ) : null}
              {findings.data!.total > listed! ? (
                <p className="text-sm text-slate-700">
                  Showing the first {listed} of {findings.data!.total}. Open the{" "}
                  <Link href="/findings" className="text-security-rose-700 underline">Findings page</Link> for the full list.
                </p>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      <section aria-labelledby={`${config.slug}-ai`} className="space-y-2 rounded-xl border border-overview-blue-200 bg-overview-blue-50 p-4">
        <h2 id={`${config.slug}-ai`} className="font-heading text-base font-semibold text-overview-blue-900">AI assistance</h2>
        <p className="text-sm text-overview-blue-900" data-ai-state={ai.state}>{ai.text}</p>
        {project.aiHints.length > 0 ? (
          <ul className="space-y-2">
            {project.aiHints.map((h, i) => (
              <li key={`${h.ruleId}-${h.file}-${h.startLine}-${i}`} className="space-y-1 rounded-lg border border-overview-blue-200 bg-white p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <AiLabel />
                  <span className="font-mono text-xs break-all">{scrubText(h.file)}:{h.startLine}</span>
                  <span className="text-xs text-slate-600">Confidence: {h.confidence}</span>
                </div>
                <p>{scrubText(h.summary)}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <div className="text-sm text-slate-700">
        <h2 className="font-heading text-base font-semibold text-slate-900">Limitations</h2>
        {config.limitations}
      </div>
    </div>
  );
}

/** Shared body of the T2 module pages: project picker, honest states, coverage, checks, findings, AI note, limitations. */
export function T2ModulePage({ config }: { config: T2PageConfig }) {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState<string>("");

  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === projectId)) setProjectId(list[0]!.id);
  }, [list, projectId]);

  const scope = useT2Scope(config.moduleId, projectId || null, projectId !== "");
  const project = scope.data?.projects.find((p) => p.projectId === projectId) ?? scope.data?.projects[0];
  const selectId = `${config.slug}-project`;

  return (
    <div className="space-y-6">
      <PageHeader
        module="security"
        title={config.title}
        trail={[{ label: "Security Center", href: "/security" }, { label: config.title }]}
      />
      <WhatIsThisPage>{config.intro}</WhatIsThisPage>
      <SecurityTabs current={config.slug as "auth" | "errors" | "reliability" | "ai-security" | "tests"} />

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
            <label htmlFor={selectId} className="text-sm font-medium">Project</label>
            <select
              id={selectId}
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              {list.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>

          {scope.isPending ? (
            <div role="status" aria-label={`Loading ${config.areaLabel} results`} className="h-32 animate-pulse rounded-xl bg-security-rose-50" />
          ) : scope.error ? (
            <ErrorNotice title={`Could not load ${config.areaLabel} results`} error={scope.error} onRetry={() => void scope.refetch()} />
          ) : !project || project.auditId === null ? (
            <EmptyState
              title={`Run an audit to check ${config.areaLabel}`}
              description={`No finished audit has checked this project with the ${config.moduleName} module yet.`}
              action={<Link href="/audits/new" className={linkBtn}>Start an audit</Link>}
            />
          ) : (
            <ProjectBody config={config} project={project} />
          )}
        </>
      )}
    </div>
  );
}
