"use client";

import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { CheckList } from "@/components/security/api-db/CheckList";
import { EntityTable } from "@/components/security/api-db/EntityTable";
import { ErDiagram } from "@/components/security/api-db/ErDiagram";
import { ModuleFindings } from "@/components/security/api-db/ModuleFindings";
import { ProjectPicker } from "@/components/security/api-db/ProjectPicker";
import { RelationsList } from "@/components/security/api-db/RelationsList";
import { schemaView, sourceLabel } from "@/components/security/api-db/format";
import { SecurityTabs } from "@/components/security/SecurityTabs";
import { useSecurityDatabase } from "@/lib/api-db-api";
import { useProjects } from "@/lib/projects-api";

const linkBtn =
  "inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2";
const h2 = "font-heading text-lg font-semibold";

export default function DatabasePage() {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState<string>("");

  const db = useSecurityDatabase(projectId || null, projectId !== "");
  const project = db.data?.projects.find((p) => p.projectId === projectId) ?? db.data?.projects[0];
  const view = project ? schemaView(project) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        module="security"
        title="Database"
        trail={[{ label: "Security Center", href: "/security" }, { label: "Database" }]}
      />
      <WhatIsThisPage>
        <p>
          This page shows the tables and columns described in your project&apos;s schema files, how they link
          to each other, and a few structural problems such as a table with no primary key.
        </p>
        <p className="mt-2">
          This is a static analysis of schema files (Prisma, SQL migrations, Django models and Alembic
          migrations), not your live database. We never connect to a database and never run migrations or
          code. What is really deployed may differ from these files. Audits read schemas only when the Database
          module is selected in the New audit wizard.
        </p>
      </WhatIsThisPage>
      <SecurityTabs current="database" />

      {projects.isPending ? (
        <div role="status" aria-label="Loading projects" className="h-24 animate-pulse rounded-xl bg-security-rose-50" />
      ) : projects.error ? (
        <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No project yet"
          description="Create a project and upload a ZIP, then run an audit with the Database module."
          action={<Link href="/projects/new" className={linkBtn}>Create a project</Link>}
        />
      ) : (
        <>
          <ProjectPicker id="db-project" projects={list} value={projectId} onChange={setProjectId} />

          {db.isPending ? (
            <div role="status" aria-label="Loading database results" className="h-32 animate-pulse rounded-xl bg-security-rose-50" />
          ) : db.error ? (
            <ErrorNotice title="Could not load database results" error={db.error} onRetry={() => void db.refetch()} />
          ) : !project || !view || view.kind === "no_audit" ? (
            <EmptyState
              title="Run an audit to read your schema"
              description="No finished audit has looked at this project's database files yet."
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

              <CheckList checks={project.checks} expected={[{ id: "db_schema_extract", name: "Database schema extraction" }]} />

              {view.kind === "not_checked" ? (
                <div className="space-y-3">
                  <p className="text-sm text-slate-700">
                    {view.outcome === "not_applicable"
                      ? "Not applicable: no database schema files were found in this project."
                      : view.outcome === "error"
                        ? "Reading the schema files failed, so nothing is shown and nothing is claimed."
                        : "No schema was read. Either the Database module was not selected for the latest audit, or the project uses a schema format we cannot read yet. Not assessed is not the same as passed."}
                  </p>
                  <Link href="/audits/new" className={linkBtn}>Start an audit</Link>
                </div>
              ) : view.kind === "empty" ? (
                <section aria-label="Result" className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="font-semibold">No tables or models found in the files we could read</p>
                  <p className="text-sm text-slate-700">
                    This does not mean there is no database. Schemas created in other ways are not visible here.
                  </p>
                </section>
              ) : project.schema && project.auditId ? (
                <>
                  <section aria-label="Sources" className="space-y-1">
                    <p className="text-sm text-slate-700">
                      {project.schema.entities.length} tables and models, {project.schema.relations.length} links.
                      Read from: {project.schema.sources.length > 0 ? project.schema.sources.map(sourceLabel).join(", ") : "unknown sources"}.
                    </p>
                    {project.schema.truncated ? (
                      <p role="note" className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-3 text-sm text-performance-amber-900">
                        The schema was cut at its size limit. Tables beyond the limit are not shown and were not assessed.
                      </p>
                    ) : null}
                  </section>

                  <section aria-labelledby="db-entities-title" className="space-y-2">
                    <h2 id="db-entities-title" className={h2}>Tables and models</h2>
                    <EntityTable
                      auditId={project.auditId}
                      entities={project.schema.entities}
                      sources={project.schema.sources}
                    />
                  </section>

                  <section aria-labelledby="db-relations-title" className="space-y-2">
                    <h2 id="db-relations-title" className={h2}>Links between tables</h2>
                    <RelationsList schema={project.schema} />
                  </section>

                  <section aria-labelledby="db-er-title" className="space-y-2">
                    <h2 id="db-er-title" className={h2}>Diagram</h2>
                    <p className="text-sm text-slate-700">
                      Drawn from the schema files, not from a live database.
                    </p>
                    <ErDiagram schema={project.schema} />
                  </section>
                </>
              ) : null}

              {project.auditId ? (
                <section aria-labelledby="db-findings-title" className="space-y-2">
                  <h2 id="db-findings-title" className={h2}>Findings from the Database module</h2>
                  <p className="text-sm text-slate-700">
                    These come from static reading of schema files. Each is a prompt to check, not proof of a
                    problem in your live database.
                  </p>
                  <ModuleFindings
                    auditId={project.auditId}
                    moduleId="04"
                    caption="Findings of the Database static analysis module"
                    emptyText="No issues found in assessed scope. That covers only the schema files we could read and only the structural checks this module runs; it does not mean the database is secure."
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
