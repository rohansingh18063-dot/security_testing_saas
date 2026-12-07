import type { DependenciesProjectDto } from "@audit/shared";
import { OutcomeBadge } from "../../OutcomeBadge";
import { checkReasonText } from "../outcome-from-check";
import { ecosystemsNeedingLockfile, lockfileHint, toOutcome } from "./format";

const CHECKS = [
  { id: "dependency_inventory", name: "Dependency inventory" },
  { id: "known_vulnerabilities", name: "Known vulnerabilities" },
  { id: "licenses", name: "Licences" },
  { id: "lockfiles", name: "Lockfiles" },
] as const;

const EXTRA_REASON: Record<string, string> = {
  no_lockfile: "At least one ecosystem has no lockfile, so exact versions are unknown.",
  vuln_db_missing: "The vulnerability database was not downloaded, so nothing could be checked.",
  vuln_db_stale: "The vulnerability database is old; results may be missing recent problems.",
  module_not_implemented: "The dependency scanner was not available for this audit.",
  no_audit_yet: "No audit has run the dependency check for this project yet.",
  not_selected: "Dependencies was not selected for the latest audit.",
};

/** The four Dependencies checks with their five-state outcome and reason. A missing check is "not assessed". */
export function DependencyChecks({ project }: { project: DependenciesProjectDto }) {
  const needing = ecosystemsNeedingLockfile(project);
  return (
    <section aria-labelledby="deps-checks-title" className="space-y-2">
      <h2 id="deps-checks-title" className="font-heading text-lg font-semibold">
        Checks
      </h2>
      <ul className="divide-y divide-slate-200 rounded-xl border border-security-rose-200">
        {CHECKS.map(({ id, name }) => {
          const check = project.checks.find((c) => c.checkId === id);
          const outcome = toOutcome(check?.outcome);
          const reason =
            check?.reason || (check?.reasonCode ? EXTRA_REASON[check.reasonCode] : undefined) || checkReasonText(check);
          const showLockfileHelp = id === "lockfiles" && outcome === "not_assessed" && needing.length > 0;
          return (
            <li key={id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="space-y-1">
                <p className="font-medium">{check?.name ?? name}</p>
                {reason ? <p className="text-sm text-slate-700">{reason}</p> : null}
                {!check ? <p className="text-sm text-slate-700">No result was returned for this check.</p> : null}
                {showLockfileHelp ? (
                  <div className="text-sm text-slate-700">
                    <p>
                      Needs a lockfile: <span className="font-medium">{needing.join(", ")}</span>. Upload your
                      package-lock.json / requirements.txt together with the project, then run the audit again.
                    </p>
                    <ul className="list-disc pl-5">
                      {needing.map((n) => (
                        <li key={n}>
                          {n}: {lockfileHint(n)}
                        </li>
                      ))}
                    </ul>
                  </div>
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
