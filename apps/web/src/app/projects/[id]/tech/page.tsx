"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import ProjectTabs from "@/components/history/ProjectTabs";
import { buildNotDetected, buildTechRows, type TechRow } from "@/components/history/tech-rows";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useDetection } from "@/lib/audit-plan-api";
import { useProject } from "@/lib/projects-api";

// Icon + text so confidence is never conveyed by colour alone.
const CONFIDENCE: Record<NonNullable<TechRow["confidence"]>, string> = {
  high: "● High",
  medium: "◐ Medium",
  low: "○ Low",
};

/** Evidence file names, rendered strictly as text. */
function Evidence({ files }: { files: readonly string[] }) {
  if (files.length === 0) return <span className="text-slate-600">None recorded</span>;
  return (
    <ul className="flex flex-wrap gap-1" aria-label="Evidence files">
      {files.map((f) => (
        <li key={f} className="max-w-full break-all rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs text-slate-700">
          {f}
        </li>
      ))}
    </ul>
  );
}

export default function ProjectTechPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const project = useProject(id);
  const detection = useDetection(id || null);
  const name = project.data?.name ?? "Project";

  const d = detection.data?.detection ?? null;
  const rows = d ? buildTechRows(d) : [];
  const notDetected = d ? buildNotDetected(d) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        module="projects"
        title={`${name}: Tech inventory`}
        trail={[
          { label: "Projects", href: "/projects" },
          { label: name, href: `/projects/${encodeURIComponent(id)}` },
          { label: "Tech inventory" },
        ]}
      />
      <ProjectTabs projectId={id} active="tech" />
      <WhatIsThisPage>
        <p>
          This is what we detected in the latest accepted ZIP: languages, frameworks, package managers and
          infrastructure files, with the files that led to each conclusion. Detection looks at file names and
          manifests only. Anything we saw but cannot assess is listed separately below.
        </p>
      </WhatIsThisPage>

      {detection.isPending ? (
        <div role="status" aria-label="Loading detection" className="h-32 animate-pulse rounded-xl bg-projects-teal-50" />
      ) : detection.error ? (
        <ErrorNotice title="Could not load the tech inventory" error={detection.error} onRetry={() => void detection.refetch()} />
      ) : !d ? (
        <p role="status" className="rounded-xl border border-dashed border-slate-400 bg-white p-4 text-sm text-slate-700">
          No detection result yet. Detection runs automatically after a ZIP is accepted. Until it finishes, we
          do not know which checks apply to this code.
        </p>
      ) : (
        <>
          <p className="text-sm text-slate-700">
            {d.stats.filesScanned.toLocaleString()} files scanned
            {d.stats.filesSkipped > 0 ? `, ${d.stats.filesSkipped.toLocaleString()} skipped` : ""}. Detector version {d.detectorVersion}.
          </p>

          {rows.length === 0 ? (
            <p className="text-sm text-slate-700">Nothing in the supported list was detected.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-projects-teal-200">
              <table className="w-full min-w-[720px] text-left text-sm">
                <caption className="sr-only">Detected technologies</caption>
                <thead className="bg-projects-teal-50 text-projects-teal-900">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">Type</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Name</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Detail</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Confidence</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Evidence files</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rows.map((r, i) => (
                    <tr key={`${r.category}-${r.name}-${i}`} className="align-top">
                      <td className="whitespace-nowrap px-4 py-3">{r.category}</td>
                      <td className="px-4 py-3 font-medium capitalize">{r.name}</td>
                      <td className="px-4 py-3">{r.detail || "None"}</td>
                      <td className="whitespace-nowrap px-4 py-3">{r.confidence ? CONFIDENCE[r.confidence] : "Not rated"}</td>
                      <td className="px-4 py-3">
                        <Evidence files={r.evidence} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <section
            aria-labelledby="not-detected-title"
            className="space-y-2 rounded-lg border border-dashed border-slate-400 bg-white p-4"
          >
            <h2 id="not-detected-title" className="font-heading text-lg font-semibold">
              Not detected / not supported
            </h2>
            {notDetected.length === 0 ? (
              <p className="text-sm text-slate-700">
                Nothing flagged. This only covers what the detector looks for; it is not a guarantee that
                nothing else is in the code.
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {notDetected.map((n, i) => (
                  <li key={`${n.kind}-${n.name}-${i}`}>
                    <span className="font-medium">{n.name}</span>
                    <span className="text-slate-700">
                      {n.kind === "unsupported" ? ", not supported yet: " : ": "}
                      {n.text}
                    </span>
                    {n.evidence.length > 0 ? <Evidence files={n.evidence} /> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
