import { scrubText } from "@audit/shared";
import Link from "next/link";
import { SeverityChip } from "../deps/SeverityChip";
import { formatLocation, severityCounts, type FindingGroup } from "./module-view";

/**
 * Findings grouped by category. The finding title is the rule's own message; when the rule wrote
 * fix advice into it, it is shown as is. No separate fix field exists in the API yet.
 * Everything is rendered as text (React escapes it); nothing here is HTML.
 */
export function GroupedFindings({
  groups,
  bySeverity,
  groupHeading,
}: {
  groups: readonly FindingGroup[];
  bySeverity: Record<string, number>;
  /** e.g. "OWASP Top 10 category" or "Resource kind" for the screen-reader caption. */
  groupHeading: string;
}) {
  const counts = severityCounts(bySeverity);
  return (
    <div className="space-y-5">
      {counts.length > 0 ? (
        <ul aria-label="Findings by severity" className="flex flex-wrap gap-2">
          {counts.map((c) => (
            <li key={c.severity} className="inline-flex items-center gap-1.5">
              <SeverityChip severity={c.severity} />
              <span className="text-sm font-medium">{c.count}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`group-${g.key}`} className="space-y-2">
          <h3 id={`group-${g.key}`} className="font-heading text-base font-semibold">
            {g.label} <span className="font-normal text-slate-600">({g.findings.length})</span>
          </h3>
          <div className="overflow-x-auto rounded-xl border border-security-rose-200">
            <table className="w-full min-w-[720px] text-left text-sm">
              <caption className="sr-only">
                {groupHeading}: {g.label}
              </caption>
              <thead className="bg-security-rose-50 text-security-rose-900">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Severity</th>
                  <th scope="col" className="px-4 py-3 font-semibold">What was found</th>
                  <th scope="col" className="px-4 py-3 font-semibold">File and line</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {g.findings.map((f) => (
                  <tr key={f.id}>
                    <td className="px-4 py-3 align-top"><SeverityChip severity={f.severity} /></td>
                    <td className="px-4 py-3 align-top">
                      <p className="font-medium">{scrubText(f.title)}</p>
                      <p className="text-xs text-slate-600">Confidence: {f.confidence}</p>
                    </td>
                    <td className="px-4 py-3 align-top font-mono text-xs break-all">{formatLocation(f)}</td>
                    <td className="px-4 py-3 align-top font-mono text-xs break-all">{scrubText(f.ruleId)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <p className="text-sm text-slate-700">
        Rules can be wrong. If a finding does not apply to your code, open the{" "}
        <Link href="/findings" className="text-security-rose-700 underline">
          Findings page
        </Link>{" "}
        to mark it as a false positive.
      </p>
    </div>
  );
}
