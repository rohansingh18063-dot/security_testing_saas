import { resolveVerdict, verdictCopy, type VerdictTone } from "@/lib/advisory/readiness";
import type { ReadinessDto } from "@/lib/advisory/types";

// Pastel boxes; the border style also differs so colour is never the only signal. The top wording uses a
// calm sky box, not a green "pass" look.
const TONE: Record<VerdictTone, string> = {
  blocked: "border-security-rose-200 bg-security-rose-50 text-security-rose-900",
  unknown: "border-dashed border-slate-400 bg-white text-slate-800",
  open: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900",
  clear: "border-reports-sky-200 bg-reports-sky-50 text-reports-sky-900",
};

/** Verdict card: shows the worse of the server verdict and the verdict derived from the lists in the response. */
export function VerdictCard({ readiness }: { readiness: ReadinessDto }) {
  const r = readiness.result;
  const verdict = resolveVerdict(r);
  const copy = verdictCopy(verdict);
  const blockers = r.mandatoryBlockers.length;
  return (
    <section aria-labelledby="verdict-title" data-verdict={verdict} className={`space-y-2 rounded-xl border-2 p-5 ${TONE[copy.tone]}`}>
      <p className="text-xs font-medium uppercase tracking-wide">Production readiness</p>
      <h2 id="verdict-title" className="font-heading text-2xl font-semibold">
        {copy.headline}
      </h2>
      <p className="text-sm">{copy.detail}</p>
      {r.statement ? <p className="text-sm">{r.statement}</p> : null}
      <p className="text-xs">
        {blockers > 0 ? `${blockers} mandatory ${blockers === 1 ? "check is" : "checks are"} blocking. ` : ""}
        {r.assessedCheckCount} {r.assessedCheckCount === 1 ? "check was" : "checks were"} assessed as passed. Policy version <code>{r.policyVersion}</code>
        {readiness.computedAt ? `, computed ${new Date(readiness.computedAt).toLocaleString()}` : ""}.
      </p>
    </section>
  );
}
