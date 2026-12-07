import type { T2TestInventoryDto } from "@audit/shared";
import { scrubText } from "@audit/shared";
import { coverageText, EXECUTION_TEXT, inventoryRows } from "./view";

/** Module 12 static inventory. Counts are approximate; execution and measured coverage are always "Not run". */
export function TestInventory({ inventory, assessed }: { inventory: T2TestInventoryDto | null; assessed: boolean }) {
  return (
    <section aria-labelledby="test-inventory-title" className="space-y-3">
      <h2 id="test-inventory-title" className="font-heading text-lg font-semibold">Test inventory (static)</h2>
      {inventory === null ? (
        <p className="text-sm text-slate-700">
          {assessed
            ? "No test inventory was recorded for this audit, so test counts are not assessed."
            : "No audit has run yet, so test counts are not assessed."}
        </p>
      ) : (
        <>
          <p className="text-sm text-slate-700">
            Counts come from reading test files, not from running them, so they are approximate
            {inventory.truncated ? " and the file list was cut off, so the real numbers may be higher" : ""}.
          </p>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {inventoryRows(inventory).map((r) => (
              <div key={r.label} className="rounded-lg border border-slate-200 bg-white p-3">
                <dt className="text-xs text-slate-600">{r.label}</dt>
                <dd className="text-lg font-semibold">{r.value}</dd>
              </div>
            ))}
          </dl>
          <dl className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
            <div className="flex flex-wrap gap-2">
              <dt className="font-medium">Test execution:</dt>
              <dd>{EXECUTION_TEXT}. Your tests were not run by this audit.</dd>
            </div>
            <div className="flex flex-wrap gap-2">
              <dt className="font-medium">Coverage:</dt>
              <dd>{coverageText(inventory.coverage)}</dd>
            </div>
          </dl>
          {inventory.worstFiles.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-security-rose-200">
              <table className="w-full min-w-[480px] text-left text-sm">
                <caption className="sr-only">Files with the most skipped or focused tests</caption>
                <thead className="bg-security-rose-50 text-security-rose-900">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">File</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Skipped</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Focused</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {inventory.worstFiles.map((w) => (
                    <tr key={w.path}>
                      <td className="px-4 py-3 font-mono text-xs break-all">{scrubText(w.path)}</td>
                      <td className="px-4 py-3">{w.skipped}</td>
                      <td className="px-4 py-3">{w.focused}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
