import { scrubText } from "@audit/shared";
import type { ReportFinding, ReportManifest } from "@/lib/reports-api";
import { MaskedValue } from "../security/MaskedValue";
import { OutcomeBadge, type Outcome } from "../OutcomeBadge";
import { formatDateTime } from "../projects/format";
import { coveragePercent, limitFindings, readinessText, scoreText, sortReportFindings } from "./format";

// All dynamic strings are rendered as React text children (escaped); never as HTML.

const h2 = "font-heading text-lg font-semibold";

/** Module status -> outcome badge. A completed module is only "assessed", never "passed": it may have findings. */
function moduleOutcome(status: string): Outcome {
  if (status === "not_applicable") return "not_applicable";
  if (status === "error") return "error";
  return "not_assessed";
}

function findingLocation(f: ReportFinding): string {
  if (f.package) {
    const v = f.package.installedVersion ?? "unknown version";
    return `${f.package.ecosystem}: ${f.package.name}@${v}${f.package.fixedVersion ? ` (fixed in ${f.package.fixedVersion})` : ""}`;
  }
  return f.filePath ? `${f.filePath}${f.line !== null ? `:${f.line}` : ""}` : "Unknown file";
}

export function ReportHeader({ manifest }: { manifest: ReportManifest }) {
  const a = manifest.audit;
  return (
    <section aria-labelledby="rep-audit-title" className="space-y-2 rounded-xl border border-reports-sky-200 bg-reports-sky-50 p-4 text-reports-sky-900">
      <h2 id="rep-audit-title" className={h2}>Audit</h2>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <div><dt className="inline font-medium">Project: </dt><dd className="inline">{a.projectName}</dd></div>
        <div><dt className="inline font-medium">Profile: </dt><dd className="inline">{a.profile}</dd></div>
        <div>
          <dt className="inline font-medium">Audited version: </dt>
          <dd className="inline font-mono text-xs">{a.contentHash ?? "unknown"}</dd>
        </div>
        <div><dt className="inline font-medium">Status: </dt><dd className="inline">{a.status}</dd></div>
        <div><dt className="inline font-medium">Started: </dt><dd className="inline">{formatDateTime(a.createdAt)}</dd></div>
        <div>
          <dt className="inline font-medium">Finished: </dt>
          <dd className="inline">{a.finishedAt ? formatDateTime(a.finishedAt) : "Not finished"}</dd>
        </div>
        <div><dt className="inline font-medium">Report generated: </dt><dd className="inline">{formatDateTime(manifest.generatedAt)}</dd></div>
        <div><dt className="inline font-medium">Report version: </dt><dd className="inline">{manifest.reportVersion}</dd></div>
      </dl>
      {manifest.scannerManifest.length > 0 ? (
        <p className="text-xs">
          Scanners: {manifest.scannerManifest.map((s) => `${s.scanner} ${s.version}`).join(", ")}
        </p>
      ) : (
        <p className="text-xs">No scanner versions were recorded.</p>
      )}
    </section>
  );
}

export function ReportScores({ manifest }: { manifest: ReportManifest }) {
  const s = manifest.scores;
  const nameOf = (id: string) => manifest.modules.find((m) => m.moduleId === id)?.name ?? `Module ${id}`;
  return (
    <section aria-labelledby="rep-scores-title" className="space-y-2">
      <h2 id="rep-scores-title" className={h2}>Scores and coverage</h2>
      {!s ? (
        <p className="text-sm text-slate-700">No score was calculated for this audit. That is not the same as a good result.</p>
      ) : (
        <>
          <p className="text-sm">
            Overall: <strong>{scoreText(s.overall.score)}</strong> with coverage {coveragePercent(s.overall.coverage)}
            {s.overall.partial ? " (partial: at least one mandatory check was skipped)" : ""}.
          </p>
          <p className="text-sm text-slate-700">{readinessText(s.readiness)}</p>
          <div className="overflow-x-auto rounded-xl border border-reports-sky-200">
            <table className="w-full min-w-[480px] text-left text-sm">
              <caption className="sr-only">Score and coverage per module</caption>
              <thead className="bg-reports-sky-50 text-reports-sky-900">
                <tr>
                  <th scope="col" className="px-4 py-2 font-semibold">Module</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Score</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Coverage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {s.modules.map((m) => (
                  <tr key={m.moduleId}>
                    <td className="px-4 py-2">{nameOf(m.moduleId)}</td>
                    <td className="px-4 py-2">{scoreText(m.score, m.displayed)}</td>
                    <td className="px-4 py-2">{coveragePercent(m.coverage)}{m.partial ? " (partial)" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-600">
            Score formula version {s.formulaVersion}. A score only reflects what was assessed.
          </p>
        </>
      )}
    </section>
  );
}

/** ALWAYS rendered, even when empty: an empty list says so explicitly. */
export function ModulesNotAssessed({ manifest }: { manifest: ReportManifest }) {
  const items = manifest.modulesNotAssessed;
  return (
    <section aria-labelledby="rep-na-title" className="space-y-2 rounded-xl border border-dashed border-slate-400 bg-white p-4">
      <h2 id="rep-na-title" className={h2}>Modules not assessed</h2>
      {items.length === 0 ? (
        <p className="text-sm text-slate-700">Every module in the audit plan was assessed. Modules outside the plan are not covered by this report.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((m) => (
            <li key={m.moduleId} className="flex flex-wrap items-center gap-2 text-sm">
              <OutcomeBadge outcome="not_assessed" reason={m.reasonCode ?? undefined} />
              <span className="font-medium">{m.name}</span>
              <span className="text-slate-700">{m.reason ?? "No reason was recorded."}</span>
            </li>
          ))}
        </ul>
      )}
      <ul className="space-y-1 border-t border-slate-200 pt-2 text-xs text-slate-600">
        {manifest.modules.map((m) => (
          <li key={m.moduleId} className="flex items-center gap-2">
            {m.status === "completed" ? (
              <span className="inline-flex items-center rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800">Assessed</span>
            ) : (
              <OutcomeBadge outcome={moduleOutcome(m.status)} reason={m.reasonCode ?? undefined} />
            )}
            <span>{m.name}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** ALWAYS rendered. The server refuses to build a report without limitations. */
export function Limitations({ manifest }: { manifest: ReportManifest }) {
  return (
    <section aria-labelledby="rep-lim-title" className="space-y-2 rounded-xl border border-reports-sky-200 bg-reports-sky-50 p-4 text-reports-sky-900">
      <h2 id="rep-lim-title" className={h2}>Limitations and assumptions</h2>
      {manifest.limitations.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {manifest.limitations.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      ) : (
        // Should be impossible: the API throws when limitations are empty. Say so rather than hide it.
        <p className="text-sm">
          This report arrived without a limitations list, which should not happen. Do not rely on it, and contact support with the report ID.
        </p>
      )}
    </section>
  );
}

export function ReportFindingsTable({ findings }: { findings: readonly ReportFinding[] }) {
  const { shown, hidden } = limitFindings(sortReportFindings(findings));
  return (
    <section aria-labelledby="rep-find-title" className="space-y-2">
      <h2 id="rep-find-title" className={h2}>Findings ({findings.length})</h2>
      {findings.length === 0 ? (
        <p className="text-sm text-slate-700">No issues found in the assessed scope. This does not cover modules that were not assessed.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-reports-sky-200">
            <table className="w-full min-w-[760px] text-left text-sm">
              <caption className="sr-only">Findings in this report. Secret values are hidden.</caption>
              <thead className="bg-reports-sky-50 text-reports-sky-900">
                <tr>
                  <th scope="col" className="px-4 py-2 font-semibold">Severity</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Finding</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Location</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Evidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {shown.map((f, i) => (
                  <tr key={f.id ?? `${f.moduleId}-${f.ruleId}-${i}`}>
                    <td className="px-4 py-2">{f.severity} <span className="text-xs text-slate-600">({f.confidence})</span></td>
                    <td className="px-4 py-2">
                      <p className="font-medium">{scrubText(f.title)}</p>
                      <p className="font-mono text-xs text-slate-600">{scrubText(f.ruleId)}</p>
                    </td>
                    <td className="px-4 py-2 font-mono text-xs">{findingLocation(f)}</td>
                    <td className="px-4 py-2">
                      {/* MaskedValue only ever renders a fixed mask shape, never a raw value. */}
                      {f.evidenceMasked ? <MaskedValue value={f.evidenceMasked} /> : <span className="text-xs text-slate-600">None</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {hidden > 0 ? (
            <p className="text-sm text-slate-700">{hidden} more findings are in the downloaded report.</p>
          ) : null}
        </>
      )}
    </section>
  );
}
