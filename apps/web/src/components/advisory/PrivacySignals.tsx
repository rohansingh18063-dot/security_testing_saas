import type { AdvisoryOverviewDto } from "@/lib/advisory/types";
import { Disclaimer } from "./AdvisoryBanner";

/**
 * Privacy data-flow inventory (module 18 static signals): where the scanner saw patterns. It is a starting point for
 * a person, never a statement about legal compliance. Evidence is file, lines and a hash, never a code snippet.
 */
export function PrivacySignals({ signals, disclaimer }: { signals: AdvisoryOverviewDto["privacySignals"]; disclaimer?: string }) {
  return (
    <section aria-labelledby="signals-title" className="space-y-2">
      <h2 id="signals-title" className="font-heading text-lg font-semibold">
        Patterns found in your code
      </h2>
      <Disclaimer text={disclaimer} />
      {signals.length === 0 ? (
        <p className="text-sm text-slate-700">No patterns were recorded. That is not evidence that no personal data is handled.</p>
      ) : (
        <ul className="space-y-2">
          {signals.map((s, i) => (
            <li key={`${s.evidence.file}:${s.evidence.startLine}:${i}`} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
              <p className="font-medium">
                {s.category.replace(/_/g, " ")}, {s.kind.replace(/_/g, " ")}
                {s.detail ? `: ${s.detail}` : ""}
              </p>
              <p className="text-xs text-slate-700">
                <code>{s.evidence.file}</code>, lines {s.evidence.startLine} to {s.evidence.endLine}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
