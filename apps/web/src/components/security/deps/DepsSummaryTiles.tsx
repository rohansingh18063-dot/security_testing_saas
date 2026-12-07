import type { DependenciesProjectDto } from "@audit/shared";
import { SEVERITY_KEYS } from "./format";
import { SEVERITY_DEF } from "./SeverityChip";

/** Four summary tiles, each in its own pastel. Counts cover assessed packages only. */
export function DepsSummaryTiles({ project }: { project: DependenciesProjectDto }) {
  const { inventory, vulnerabilities, licenses } = project;
  const indirect = Math.max(0, inventory.total - inventory.direct);
  const sev = SEVERITY_KEYS.filter((k) => (vulnerabilities.bySeverity[k] ?? 0) > 0);
  const attention = licenses.copyleftCount + licenses.unknownCount;
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-lg border border-projects-teal-200 bg-projects-teal-50 p-3">
        <dt className="text-xs text-projects-teal-900">Packages found</dt>
        <dd className="text-2xl font-semibold text-projects-teal-900">{inventory.total}</dd>
      </div>
      <div className="rounded-lg border border-security-rose-200 bg-security-rose-50 p-3">
        <dt className="text-xs text-security-rose-900">Known problems in assessed packages</dt>
        <dd className="text-2xl font-semibold text-security-rose-900">{vulnerabilities.total}</dd>
        <dd className="mt-1 text-xs text-security-rose-900">
          {sev.length > 0 ? sev.map((k) => `${SEVERITY_DEF[k]?.label ?? k}: ${vulnerabilities.bySeverity[k]}`).join(", ") : "None listed"}
        </dd>
      </div>
      <div className="rounded-lg border border-audits-violet-200 bg-audits-violet-50 p-3">
        <dt className="text-xs text-audits-violet-900">Direct / indirect</dt>
        <dd className="text-2xl font-semibold text-audits-violet-900">
          {inventory.direct} / {indirect}
        </dd>
        <dd className="mt-1 text-xs text-audits-violet-900">Direct: you chose them. Indirect: they came with another package.</dd>
      </div>
      <div className="rounded-lg border border-performance-amber-200 bg-performance-amber-50 p-3">
        <dt className="text-xs text-performance-amber-900">Licences needing attention</dt>
        <dd className="text-2xl font-semibold text-performance-amber-900">{attention}</dd>
        <dd className="mt-1 text-xs text-performance-amber-900">
          {licenses.copyleftCount} copyleft, {licenses.unknownCount} unknown
        </dd>
      </div>
    </dl>
  );
}
