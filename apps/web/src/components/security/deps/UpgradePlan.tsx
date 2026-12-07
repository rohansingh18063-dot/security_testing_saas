import type { DependenciesProjectDto } from "@audit/shared";
import { bumpLabel, bumpNote } from "./format";
import { SeverityChip } from "./SeverityChip";

/** Which upgrades fix the most known problems. Only covers the packages we could assess. */
export function UpgradePlan({ plan }: { plan: DependenciesProjectDto["upgradePlan"] }) {
  if (plan.length === 0) {
    return (
      <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
        No upgrades needed for the packages we could assess.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border border-security-rose-200">
        <table className="w-full min-w-[760px] text-left text-sm">
          <caption className="sr-only">Suggested package upgrades</caption>
          <thead className="bg-security-rose-50 text-security-rose-900">
            <tr>
              <th scope="col" className="px-4 py-3 font-semibold">Package</th>
              <th scope="col" className="px-4 py-3 font-semibold">Upgrade</th>
              <th scope="col" className="px-4 py-3 font-semibold">Size</th>
              <th scope="col" className="px-4 py-3 font-semibold">Problems fixed</th>
              <th scope="col" className="px-4 py-3 font-semibold">Highest severity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {plan.map((u) => (
              <tr key={`${u.ecosystem}:${u.name}:${u.installedVersion}`}>
                <td className="px-4 py-3">
                  <p className="font-mono text-xs">{u.name}</p>
                  <p className="text-xs text-slate-600">{u.ecosystem}</p>
                </td>
                <td className="px-4 py-3 font-mono text-xs">
                  {u.recommendedVersion ? (
                    <>
                      {u.installedVersion} <span aria-label="to">{"->"}</span> {u.recommendedVersion}
                    </>
                  ) : (
                    <>
                      {u.installedVersion}
                      <p className="font-sans text-xs text-slate-700">{u.note || "No fixed version published yet"}</p>
                    </>
                  )}
                </td>
                <td className="px-4 py-3">
                  {u.recommendedVersion ? (
                    <span className="inline-flex rounded-full border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium">
                      {bumpLabel(u.bump)}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-600">-</span>
                  )}
                </td>
                <td className="px-4 py-3">{u.fixesCount}</td>
                <td className="px-4 py-3"><SeverityChip severity={u.maxSeverity} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-600">
        Major upgrades may break things. Patch and minor upgrades are usually safer, but test them too.
        {plan.some((u) => u.recommendedVersion && bumpNote(u.bump)) ? " Some upgrades above are marked Major or Unknown size." : ""}
      </p>
    </div>
  );
}
