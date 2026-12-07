import type { DbSchemaResponse } from "@audit/shared";
import { clampText, resolveRelations } from "./format";

/** Foreign-key style links between tables. Ends that are not among the parsed files are marked, not hidden. */
export function RelationsList({ schema }: { schema: Pick<DbSchemaResponse, "entities" | "relations"> }) {
  const rows = resolveRelations(schema);
  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
        No links between tables were found in the schema files. Links that are only enforced in application code
        are not visible to this analysis.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-security-rose-200">
      <table className="w-full min-w-[560px] text-left text-sm">
        <caption className="sr-only">Links between tables</caption>
        <thead className="bg-security-rose-50 text-security-rose-900">
          <tr>
            <th scope="col" className="px-4 py-3 font-semibold">From</th>
            <th scope="col" className="px-4 py-3 font-semibold">Points to</th>
            <th scope="col" className="px-4 py-3 font-semibold">Through column</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map((r) => (
            <tr key={`${r.from}>${r.to}>${r.via ?? ""}`}>
              <td className="px-4 py-2 font-mono text-xs">
                {clampText(r.from, 80)}
                {!r.fromKnown ? <span className="ml-2 font-sans text-slate-600">(not in the parsed files)</span> : null}
              </td>
              <td className="px-4 py-2 font-mono text-xs">
                {clampText(r.to, 80)}
                {!r.toKnown ? <span className="ml-2 font-sans text-slate-600">(not in the parsed files)</span> : null}
              </td>
              <td className="px-4 py-2 font-mono text-xs">{r.via ? clampText(r.via, 80) : "Not stated"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
