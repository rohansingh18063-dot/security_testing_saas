import type { DbFreshnessDto } from "@audit/shared";
import type { ReactElement } from "react";
import { formatDateTime } from "../../projects/format";
import { formatAge } from "./format";

const svg = (children: ReactElement) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

// Icon shape + text + border style per level; colour is never the only signal.
const LEVEL: Record<string, { word: string; box: string; icon: ReactElement }> = {
  fresh: { word: "Fresh", box: "border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900", icon: svg(<path d="M5 12.5l4.5 4.5L19 7" />) },
  aging: { word: "Getting old", box: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900", icon: svg(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>) },
  stale: { word: "Out of date", box: "border-security-rose-700 bg-security-rose-50 text-security-rose-900", icon: svg(<path d="M12 3l10 18H2L12 3zM12 10v5M12 18h.01" />) },
  unknown: { word: "Date unknown", box: "border-dashed border-slate-400 bg-white text-slate-800", icon: svg(<><circle cx="12" cy="12" r="9" strokeDasharray="3 3" /><path d="M12 17h.01" /></>) },
};

/** Always shows when the vulnerability database was last updated, with a warning when it is old or unknown. */
export function DbFreshnessBadge({ db }: { db: DbFreshnessDto | null }) {
  if (!db) {
    return (
      <p className="text-sm text-slate-700">
        Vulnerability database: no information for this audit, so the results are not backed by a known database date.
      </p>
    );
  }
  const def = LEVEL[db.level] ?? LEVEL.unknown!;
  const stale = db.level === "stale" || db.level === "unknown";
  return (
    <div className="space-y-2">
      <p className={`inline-flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm ${def.box}`}>
        {def.icon}
        <span className="font-medium">{def.word}</span>
        <span>
          {db.updatedAt
            ? `Vulnerability database updated ${formatDateTime(db.updatedAt)} (${formatAge(db.ageDays)})`
            : "Vulnerability database update date is unknown"}
        </span>
      </p>
      {stale ? (
        <p role="note" className="text-sm text-security-rose-900">
          {db.level === "stale"
            ? "This database is old. Results may be missing recent problems."
            : "We cannot tell how old this database is. Results may be missing recent problems."}
        </p>
      ) : null}
    </div>
  );
}
