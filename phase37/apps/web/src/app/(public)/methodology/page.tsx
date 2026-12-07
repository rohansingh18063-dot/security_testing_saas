import type { Metadata } from "next";
import {
  CONFIDENCE_FACTORS,
  COUNT_CAP,
  COVERAGE_DISPLAY_THRESHOLD,
  IMPLEMENTED_MODULES,
  MODULE_REGISTRY,
  SCORE_FORMULA_VERSION,
  SEVERITY_WEIGHTS,
} from "@audit/shared";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import {
  CHANGELOG,
  LIMITATIONS,
  METHODOLOGY_UPDATED,
  METHODOLOGY_VERSION,
  OUTCOMES,
  accuracyReportUrl,
} from "./methodology-content";

export const metadata: Metadata = {
  title: "How we check: detection methodology",
  description: "What the platform checks, how results and scores are decided, and what it cannot do.",
};

// Everything on this page comes from code constants (no fetch, no tenant data, no cookies).
// Deliberately NOT `dynamic = "force-static"`: the root layout reads the CSP nonce header, and a forced-static page
// would render without a nonce and Next's scripts would be blocked by the strict CSP. See the integration note.

const card = "rounded-xl border border-overview-blue-200 bg-white p-4";
const h2 = "font-heading text-lg font-semibold text-overview-blue-900";

export default function MethodologyPage() {
  const available = new Set(IMPLEMENTED_MODULES);
  const accuracyUrl = accuracyReportUrl(process.env.NEXT_PUBLIC_ACCURACY_REPORT_URL);
  const sev = Object.entries(SEVERITY_WEIGHTS);
  const conf = Object.entries(CONFIDENCE_FACTORS);

  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">How we check: detection methodology</h1>
      <p className="text-sm">
        Page version {METHODOLOGY_VERSION}, updated {METHODOLOGY_UPDATED}. Score formula version {SCORE_FORMULA_VERSION}.
      </p>

      <WhatIsThisPage>
        <p>
          This page explains, in plain words, what the platform looks at, how it decides a result, how the scores are
          worked out, and what it cannot tell you. It does not show any customer data.
        </p>
      </WhatIsThisPage>

      <section className={card} aria-labelledby="what-checked">
        <h2 id="what-checked" className={h2}>What is checked</h2>
        <p className="mt-1 text-sm">
          The platform has 21 modules. Only the ones marked Available run today. The others are planned and are shown
          as &quot;not assessed&quot; in any audit that selects them; they are never counted as passed.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Modules and whether they are available</caption>
            <thead>
              <tr className="border-b border-overview-blue-200">
                <th scope="col" className="py-2 pr-3">Module</th>
                <th scope="col" className="py-2 pr-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {MODULE_REGISTRY.map((m) => (
                <tr key={m.id} className="border-b border-overview-blue-100">
                  <td className="py-2 pr-3">{m.id} {m.name}</td>
                  <td className="py-2 pr-3">
                    {available.has(m.id) ? "Available" : `Not yet available (planned for phase ${m.plannedPhase})`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={card} aria-labelledby="outcomes">
        <h2 id="outcomes" className={h2}>The five outcomes of a check</h2>
        <p className="mt-1 text-sm">
          Every check ends in exactly one of these, and they are always shown separately. A check that did not run is
          never shown as a pass.
        </p>
        <dl className="mt-3 space-y-2 text-sm">
          {OUTCOMES.map((o) => (
            <div key={o.name}>
              <dt className="font-semibold">{o.name}</dt>
              <dd>{o.meaning}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm">
          When nothing is found we say &quot;no issues found in assessed scope&quot;, because that is all a scan can
          honestly say.
        </p>
      </section>

      <section className={card} aria-labelledby="scores">
        <h2 id="scores" className={h2}>How scores work</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          <li>Each module starts at 100. Every finding takes points off: its severity weight times its confidence factor.</li>
          <li>
            Severity weights:{" "}
            {sev.map(([k, v]) => `${k} ${v}`).join(", ")}.
          </li>
          <li>
            Confidence factors:{" "}
            {conf.map(([k, v]) => `${k.replace("_", " ")} ${v}`).join(", ")}.
          </li>
          <li>
            Per severity, the weighted count is capped at {COUNT_CAP}, so one noisy rule cannot flatten a score alone.
          </li>
          <li>
            A module score is shown only when at least {Math.round(COVERAGE_DISPLAY_THRESHOLD * 100)}% of its checks were
            assessed. Below that we show &quot;insufficient coverage&quot; instead of a number.
          </li>
          <li>
            The overall score can never be higher than the share of work that was actually assessed. 100 is impossible
            unless everything planned was assessed.
          </li>
          <li>The formula is versioned, and each report records the version it used, so older reports stay reproducible.</li>
        </ul>
      </section>

      <section className={card} aria-labelledby="ai">
        <h2 id="ai" className={h2}>Where AI fits</h2>
        <p className="mt-1 text-sm">
          AI is off unless an organisation turns it on. When it is on, its text is labelled &quot;AI-generated&quot;, points
          to the evidence it is based on, and is shown next to the result, not instead of it. The rule-based engine alone
          decides severity, status and every check outcome. Text inside customer code that tries to instruct the AI has
          no effect on those decisions.
        </p>
      </section>

      <section className={card} aria-labelledby="limits">
        <h2 id="limits" className={h2}>Limitations</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {LIMITATIONS.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </section>

      <section className={card} aria-labelledby="accuracy">
        <h2 id="accuracy" className={h2}>Accuracy report</h2>
        {accuracyUrl ? (
          <p className="mt-1 text-sm">
            We measure how often rules find real issues and how often they raise false alarms, against test projects
            with known answers.{" "}
            <a className="text-overview-blue-700 underline" href={accuracyUrl} rel="noopener noreferrer">
              Read the accuracy report
            </a>
            .
          </p>
        ) : (
          <p className="mt-1 text-sm">
            The accuracy report is not published yet. Until it is, please treat every result as unmeasured for accuracy.
          </p>
        )}
      </section>

      <section className={card} aria-labelledby="changes">
        <h2 id="changes" className={h2}>Changes to this page</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {CHANGELOG.map((c) => (
            <li key={c.version}>
              {c.date} (version {c.version}): {c.note}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
