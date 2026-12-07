"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { RotationChecklist } from "@/components/security/RotationChecklist";
import { SecretsChecks } from "@/components/security/SecretsChecks";
import { SecretsFindingsTable } from "@/components/security/SecretsFindingsTable";
import { SecurityTabs } from "@/components/security/SecurityTabs";
import { GIT_HISTORY_TEXT, secretsView } from "@/components/security/outcome-from-check";
import { useProjects } from "@/lib/projects-api";
import { useSecuritySecrets } from "@/lib/security-api";

const linkBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2";

export default function SecretsPage() {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState<string>("");

  // Default to the first project; also recover if the chosen one disappears.
  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === projectId)) setProjectId(list[0]!.id);
  }, [list, projectId]);

  const secrets = useSecuritySecrets(projectId || null, projectId !== "");
  const project = secrets.data?.projects.find((p) => p.projectId === projectId) ?? secrets.data?.projects[0];
  const view = project ? secretsView(project) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        module="security"
        title="Secrets"
        trail={[{ label: "Security Center", href: "/security" }, { label: "Secrets" }]}
      />
      <WhatIsThisPage>
        <p>
          Secrets are passwords, keys and tokens that should never be written in code. If one is
          committed, anyone who sees the code can use it. This page lists secrets found in the files
          of your latest audit. The values are never stored or shown; you only see where they are.
        </p>
        <p className="mt-2">
          Audits check for secrets only when the Secrets module is selected in the New audit wizard.
        </p>
      </WhatIsThisPage>
      <SecurityTabs current="secrets" />

      {projects.isPending ? (
        <div role="status" aria-label="Loading projects" className="h-24 animate-pulse rounded-xl bg-security-rose-50" />
      ) : projects.error ? (
        <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No project yet"
          description="Create a project and upload a ZIP, then run an audit with the Secrets module."
          action={<Link href="/projects/new" className={linkBtn}>Create a project</Link>}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="secrets-project" className="text-sm font-medium">
              Project
            </label>
            <select
              id="secrets-project"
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

          {secrets.isPending ? (
            <div role="status" aria-label="Loading secrets results" className="h-32 animate-pulse rounded-xl bg-security-rose-50" />
          ) : secrets.error ? (
            <ErrorNotice title="Could not load secrets results" error={secrets.error} onRetry={() => void secrets.refetch()} />
          ) : !project || !view || view.kind === "no_audit" ? (
            <EmptyState
              title="Run an audit to check for secrets"
              description="No finished audit has checked this project for secrets yet."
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

              <SecretsChecks checks={project.checks} />

              {view.kind === "clean" ? (
                <section aria-label="Result" className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="font-semibold">No hard-coded secrets found in the files we assessed</p>
                  <p className="text-sm text-slate-700">
                    This does not mean the project is secure. Git history was not assessed: {GIT_HISTORY_TEXT}.
                  </p>
                </section>
              ) : null}

              {view.kind === "not_checked" ? (
                <p className="text-sm text-slate-700">
                  No findings are shown because the files were not checked. Not assessed is not the same as passed.
                </p>
              ) : null}

              {view.kind === "findings" ? (
                <>
                  <section aria-labelledby="findings-title" className="space-y-2">
                    <h2 id="findings-title" className="font-heading text-lg font-semibold">
                      Findings ({view.count})
                    </h2>
                    {project.findings.length > 0 ? (
                      <SecretsFindingsTable findings={project.findings} />
                    ) : (
                      <p className="text-sm text-slate-700">The findings could not be listed. Reload the page to try again.</p>
                    )}
                  </section>
                  <RotationChecklist />
                </>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}
