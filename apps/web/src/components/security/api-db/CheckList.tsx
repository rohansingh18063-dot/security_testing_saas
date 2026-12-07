import type { ApiDbCheckDto } from "@/lib/api-db-api";
import { OutcomeBadge } from "../../OutcomeBadge";
import { checkReasonText } from "../outcome-from-check";
import { toOutcome } from "./format";

const EXTRA_REASON: Record<string, string> = {
  no_audit_yet: "No audit has run this check for this project yet.",
  not_selected: "This module was not selected for the latest audit.",
  module_not_implemented: "This scanner was not available for this audit.",
  framework_not_supported: "No supported framework was recognised, so nothing was read.",
  no_schema_files: "No supported schema files were found.",
};

/**
 * One row per check with its five-state outcome. A check the API did not return is
 * shown as "Not assessed", never as passed; the expected name is used for it.
 */
export function CheckList({
  checks,
  expected,
}: {
  checks: readonly ApiDbCheckDto[];
  expected: readonly { id: string; name: string }[];
}) {
  return (
    <section aria-labelledby="apidb-checks-title" className="space-y-2">
      <h2 id="apidb-checks-title" className="font-heading text-lg font-semibold">
        Checks
      </h2>
      <ul className="divide-y divide-slate-200 rounded-xl border border-security-rose-200">
        {expected.map(({ id, name }) => {
          const check = checks.find((c) => c.checkId === id);
          const reason =
            check?.reason || (check?.reasonCode ? EXTRA_REASON[check.reasonCode] : undefined) || checkReasonText(check);
          return (
            <li key={id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="space-y-1">
                <p className="font-medium">{check?.name ?? name}</p>
                {reason ? <p className="text-sm text-slate-700">{reason}</p> : null}
                {!check ? <p className="text-sm text-slate-700">No result was returned for this check.</p> : null}
              </div>
              <OutcomeBadge outcome={toOutcome(check?.outcome)} reason={check?.reasonCode ?? undefined} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
