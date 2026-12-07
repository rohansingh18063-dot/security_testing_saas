import { CONFIDENCE_FACTORS, SEVERITY_WEIGHTS, getModuleInfo, type ScoreSummary } from "@audit/shared";
import { MIN_DISPLAY_COVERAGE, pct, scoreText } from "./format";

/**
 * "How is this calculated?" popover. A native <details> element: keyboard and
 * screen-reader friendly with no script. The formula version comes from the
 * stored score summary; weights come from the shared constants of the same
 * formula version (the API does not echo them, so a future version bump must
 * change the shared constants and the stored version together).
 */
export function FormulaPopover({ summary }: { summary: ScoreSummary }) {
  return (
    <details className="group rounded-lg border border-overview-blue-200 bg-white text-sm">
      <summary className="min-h-[44px] cursor-pointer list-none px-3 py-3 font-medium text-overview-blue-700 hover:bg-overview-blue-50">
        How is this calculated?
      </summary>
      <div className="space-y-3 border-t border-overview-blue-200 p-3 text-slate-800">
        <p>
          Formula version <code>{summary.formulaVersion}</code>. Module score = 100 minus the sum of
          (severity weight x confidence factor) for each finding. A score is shown only when at least{" "}
          {pct(MIN_DISPLAY_COVERAGE)} of the planned checks were assessed. The overall score is capped by
          coverage, and 100 is only possible when every planned check was assessed.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <table className="w-full text-left text-xs">
            <caption className="pb-1 text-left font-semibold">Severity weight</caption>
            <tbody>
              {Object.entries(SEVERITY_WEIGHTS).map(([k, v]) => (
                <tr key={k} className="border-t border-slate-200">
                  <th scope="row" className="py-1 font-normal capitalize">
                    {k}
                  </th>
                  <td className="py-1 text-right">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="w-full text-left text-xs">
            <caption className="pb-1 text-left font-semibold">Confidence factor</caption>
            <tbody>
              {Object.entries(CONFIDENCE_FACTORS).map(([k, v]) => (
                <tr key={k} className="border-t border-slate-200">
                  <th scope="row" className="py-1 font-normal">
                    {k.replace("_", " ")}
                  </th>
                  <td className="py-1 text-right">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[360px] text-left text-xs">
            <caption className="pb-1 text-left font-semibold">Inputs per module in this audit</caption>
            <thead>
              <tr className="text-slate-600">
                <th scope="col" className="py-1 font-medium">Module</th>
                <th scope="col" className="py-1 text-right font-medium">Coverage</th>
                <th scope="col" className="py-1 text-right font-medium">Score</th>
                <th scope="col" className="py-1 text-right font-medium">Shown</th>
              </tr>
            </thead>
            <tbody>
              {summary.modules.map((m) => (
                <tr key={m.moduleId} className="border-t border-slate-200">
                  <th scope="row" className="py-1 font-normal">
                    {getModuleInfo(m.moduleId)?.name ?? `Module ${m.moduleId}`}
                  </th>
                  <td className="py-1 text-right">{pct(m.coverage)}</td>
                  <td className="py-1 text-right">{scoreText(m.score)}</td>
                  <td className="py-1 text-right">{m.displayed === "score" ? "Yes" : "No, low coverage"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-700">
          Overall cap for this audit: {scoreText(summary.overall.cap)}. Overall coverage:{" "}
          {pct(summary.overall.coverage)}.
        </p>
      </div>
    </details>
  );
}
