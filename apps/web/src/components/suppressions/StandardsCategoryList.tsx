import { categoryView, type StandardsCategory } from "./helpers";

const ICON_ASSESSED = "M5 12.5l4.5 4.5L19 7";
// Dashed circle + question mark, same idea as the "not assessed" outcome badge.
const ICON_NOT = "M9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1-1.5 2M12 17h.01";

/**
 * One row per standard category. Assessed = at least one implemented module covers it (decided by
 * the API's coverage table). The chip always has an icon AND text and the not-assessed chip has a
 * dashed border, so colour is never the only signal. Nothing here says passed, secure or compliant.
 */
export function StandardsCategoryList({ categories }: { categories: readonly StandardsCategory[] }) {
  return (
    <ul className="space-y-2">
      {categories.map((c) => {
        const v = categoryView(c);
        return (
          <li key={c.id} className="flex flex-wrap items-start gap-3 rounded-xl border border-slate-200 bg-white p-3">
            <span className="w-12 shrink-0 font-mono text-sm font-semibold">{c.id}</span>
            <div className="min-w-0 flex-1 basis-56">
              <p className="font-medium">{c.name}</p>
              <p className="text-sm text-slate-700">{v.resultText}</p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                v.assessed ? "border-security-rose-200 bg-security-rose-50 text-security-rose-900" : "border-dashed border-slate-400 bg-white text-slate-800"
              }`}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {v.assessed ? null : <circle cx="12" cy="12" r="9" strokeDasharray="3 3" />}
                <path d={v.assessed ? ICON_ASSESSED : ICON_NOT} />
              </svg>
              {v.statusLabel}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
