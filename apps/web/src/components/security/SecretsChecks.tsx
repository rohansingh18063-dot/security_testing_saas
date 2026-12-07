import type { SecretsCheckDto } from "@audit/shared";
import { OutcomeBadge } from "../OutcomeBadge";
import { checkOutcome, checkReasonText, GIT_HISTORY_TEXT } from "./outcome-from-check";

const NAMES: Record<string, string> = {
  secrets_in_files: "Secrets in files",
  secrets_in_git_history: "Secrets in git history",
};

/** The two Secrets checks with their five-state outcome and the reason when not assessed. */
export function SecretsChecks({ checks }: { checks: readonly SecretsCheckDto[] }) {
  // Always show both rows, even if the API omitted one: a missing check is "not assessed".
  const ids = ["secrets_in_files", "secrets_in_git_history"] as const;
  return (
    <section aria-labelledby="secrets-checks-title" className="space-y-2">
      <h2 id="secrets-checks-title" className="font-heading text-lg font-semibold">
        Checks
      </h2>
      <ul className="divide-y divide-slate-200 rounded-xl border border-security-rose-200">
        {ids.map((id) => {
          const check = checks.find((c) => c.checkId === id);
          // History is never assessable for ZIP uploads, whatever the API sent.
          const isHistory = id === "secrets_in_git_history";
          const outcome = isHistory ? "not_assessed" : checkOutcome(check);
          const reason = isHistory ? GIT_HISTORY_TEXT : checkReasonText(check);
          return (
            <li key={id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div>
                <p className="font-medium">{check?.name ?? NAMES[id]}</p>
                {isHistory ? (
                  <p className="text-sm text-slate-700">Not assessed - {GIT_HISTORY_TEXT}</p>
                ) : reason ? (
                  <p className="text-sm text-slate-700">{reason}</p>
                ) : null}
              </div>
              <OutcomeBadge outcome={outcome} reason={check?.reasonCode ?? undefined} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
