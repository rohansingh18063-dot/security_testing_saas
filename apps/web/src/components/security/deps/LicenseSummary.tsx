import type { DependenciesProjectDto } from "@audit/shared";

const CATEGORY_LABEL: Record<string, string> = {
  permissive: "Permissive (few conditions)",
  weak_copyleft: "Weak copyleft (share changes to that library)",
  strong_copyleft: "Strong copyleft (may require sharing your code)",
  network_copyleft: "Network copyleft (applies to hosted software too)",
  public_domain: "Public domain",
  proprietary_or_unknown: "Proprietary or unknown",
};
const ORDER = ["permissive", "public_domain", "weak_copyleft", "strong_copyleft", "network_copyleft", "proprietary_or_unknown"];

/** Licence summary grouped by category. Informational only; the legal-advice line is always shown. */
export function LicenseSummary({ licenses }: { licenses: DependenciesProjectDto["licenses"] }) {
  const cats = [
    ...ORDER.filter((c) => (licenses.byCategory[c] ?? 0) > 0),
    ...Object.keys(licenses.byCategory).filter((c) => !ORDER.includes(c) && (licenses.byCategory[c] ?? 0) > 0),
  ];
  const top = [...licenses.items].sort((a, b) => b.count - a.count || a.license.localeCompare(b.license)).slice(0, 12);
  return (
    <div className="space-y-3 rounded-xl border border-performance-amber-200 bg-white p-4">
      {cats.length === 0 ? (
        <p className="text-sm text-slate-700">No licence information was found for the assessed packages.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {cats.map((c) => (
            <li key={c} className="flex items-center justify-between gap-3 rounded-lg bg-performance-amber-50 px-3 py-2 text-sm text-performance-amber-900">
              <span>{CATEGORY_LABEL[c] ?? c}</span>
              <span className="font-semibold">{licenses.byCategory[c]}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-slate-700">
        Unknown licences: <span className="font-medium">{licenses.unknownCount}</span>. Packages with no declared
        licence are not assumed to be free to use.
      </p>
      {top.length > 0 ? (
        <p className="text-xs text-slate-700">
          Most common: {top.map((i) => `${i.license} (${i.count})`).join(", ")}
        </p>
      ) : null}
      <p className="text-xs font-medium text-slate-700">This is a summary, not legal advice.</p>
    </div>
  );
}
