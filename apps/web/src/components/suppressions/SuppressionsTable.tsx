"use client";

import type { SuppressionDto } from "@audit/shared";
import { ExpiryBadge } from "./ExpiryBadge";
import { describeSuppression, sortSuppressions } from "./helpers";

/**
 * Suppressions of one project. All text (rule id, path pattern, reason) is user-typed and rendered
 * as plain text. "End now" is offered only for active rows; expired rows stay as history.
 */
export function SuppressionsTable({
  suppressions,
  onEnd,
}: {
  suppressions: readonly SuppressionDto[];
  onEnd: (s: SuppressionDto) => void;
}) {
  const rows = sortSuppressions(suppressions);
  return (
    <div className="overflow-x-auto rounded-xl border border-findings-orange-200">
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="sr-only">Suppressions, active first</caption>
        <thead className="bg-findings-orange-50 text-findings-orange-900">
          <tr>
            <th scope="col" className="p-3">What it covers</th>
            <th scope="col" className="p-3">Reason</th>
            <th scope="col" className="p-3">Ends</th>
            <th scope="col" className="p-3">Created</th>
            <th scope="col" className="p-3"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id} className="border-t border-slate-200 align-top">
              <td className="break-words p-3">{describeSuppression(s)}</td>
              <td className="max-w-xs break-words p-3">{s.reason}</td>
              <td className="p-3">
                <ExpiryBadge status={s.status} expiresAt={s.expiresAt} />
              </td>
              <td className="p-3 text-slate-700">{new Date(s.createdAt).toLocaleDateString()}</td>
              <td className="p-3">
                {s.status === "active" ? (
                  <button
                    type="button"
                    onClick={() => onEnd(s)}
                    className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm font-medium hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-findings-orange-700"
                  >
                    End now
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
