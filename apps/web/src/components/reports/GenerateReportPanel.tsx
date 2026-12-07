"use client";

import { listAudits } from "@/lib/audits-api";
import { useProjects } from "@/lib/projects-api";
import { useCreateReport, type ReportFormat } from "@/lib/reports-api";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { EmptyState } from "../EmptyState";
import { ErrorNotice } from "../projects/ErrorNotice";
import { formatDateTime } from "../projects/format";
import { FORMAT_CHOICES, isReportableStatus } from "./format";

const field = "min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-reports-sky-700";

/** Project + audit + format pickers built from real data. Generates through POST /reports. */
export function GenerateReportPanel() {
  const projects = useProjects();
  const list = projects.data?.projects ?? [];
  const [projectId, setProjectId] = useState("");
  const [auditId, setAuditId] = useState("");
  const [format, setFormat] = useState<ReportFormat>("html");
  const create = useCreateReport();

  useEffect(() => {
    if (list.length > 0 && !list.some((p) => p.id === projectId)) setProjectId(list[0]!.id);
  }, [list, projectId]);

  const audits = useQuery({
    queryKey: ["audits", "list", projectId],
    queryFn: ({ signal }) => listAudits(projectId, signal),
    enabled: projectId !== "",
  });
  // Newest first; only audits that finished with a result can be reported on.
  const reportable = (audits.data?.audits ?? [])
    .filter((a) => isReportableStatus(a.status))
    .sort((a, b) => (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt));

  useEffect(() => {
    if (!reportable.some((a) => a.id === auditId)) setAuditId(reportable[0]?.id ?? "");
  }, [reportable, auditId]);

  if (projects.isPending) {
    return <div role="status" aria-label="Loading projects" className="h-24 animate-pulse rounded-xl bg-reports-sky-50" />;
  }
  if (projects.error) {
    return <ErrorNotice title="Could not load projects" error={projects.error} onRetry={() => void projects.refetch()} />;
  }
  if (list.length === 0) {
    return (
      <EmptyState
        title="No project yet"
        description="A report needs a finished audit. Create a project, upload a ZIP and run an audit first."
        action={
          <Link href="/projects/new" className="inline-flex min-h-[44px] items-center rounded-lg bg-reports-sky-700 px-4 text-sm font-medium text-white">
            Create a project
          </Link>
        }
      />
    );
  }

  return (
    <section aria-labelledby="generate-title" className="space-y-4 rounded-xl border border-reports-sky-200 bg-reports-sky-50 p-4">
      <h2 id="generate-title" className="font-heading text-lg font-semibold text-reports-sky-900">
        Generate a report
      </h2>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (auditId) create.mutate({ auditId, format });
        }}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label htmlFor="rep-project" className="text-sm font-medium">Project</label>
            <select id="rep-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={field}>
              {list.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="rep-audit" className="text-sm font-medium">Audit</label>
            <select
              id="rep-audit"
              value={auditId}
              onChange={(e) => setAuditId(e.target.value)}
              disabled={reportable.length === 0}
              className={field}
            >
              {reportable.length === 0 ? <option value="">No finished audit</option> : null}
              {reportable.map((a) => (
                <option key={a.id} value={a.id}>
                  {formatDateTime(a.finishedAt ?? a.createdAt)} ({a.profile}
                  {a.status === "completed_partial" ? ", partial" : ""})
                </option>
              ))}
            </select>
          </div>
        </div>

        {audits.error ? (
          <ErrorNotice title="Could not load audits" error={audits.error} onRetry={() => void audits.refetch()} />
        ) : !audits.isPending && reportable.length === 0 ? (
          <p className="text-sm text-slate-700">
            This project has no finished audit yet.{" "}
            <Link href="/audits/new" className="text-reports-sky-700 underline">Start an audit</Link>
          </p>
        ) : null}

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Format</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {FORMAT_CHOICES.map((f) => (
              <label
                key={f.id}
                className={`flex min-h-[44px] cursor-pointer flex-col rounded-lg border bg-white p-3 text-sm ${
                  format === f.id ? "border-2 border-reports-sky-700" : "border-slate-300"
                }`}
              >
                <span className="flex items-center gap-2 font-medium">
                  <input type="radio" name="rep-format" value={f.id} checked={format === f.id} onChange={() => setFormat(f.id)} />
                  {f.label}
                </span>
                <span className="text-xs text-slate-600">{f.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <p className="text-xs text-slate-700">
          Every report lists the modules that were not assessed and the limitations of the audit. A report cannot be generated without those sections.
        </p>

        <button
          type="submit"
          disabled={!auditId || create.isPending}
          className="min-h-[44px] rounded-lg bg-reports-sky-700 px-4 text-sm font-medium text-white hover:bg-reports-sky-900 focus:outline-none focus:ring-2 focus:ring-reports-sky-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {create.isPending ? "Generating..." : "Generate report"}
        </button>

        {create.error ? <ErrorNotice title="Could not generate the report" error={create.error} /> : null}
        {create.isSuccess ? (
          <p role="status" className="text-sm text-reports-sky-900">
            Report created.{" "}
            <Link href={`/reports/${create.data.id}`} className="underline">Preview it</Link>
          </p>
        ) : null}
      </form>
    </section>
  );
}
