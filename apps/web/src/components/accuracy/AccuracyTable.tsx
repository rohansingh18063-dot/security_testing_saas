// Text-only rendering. Every value is a React text node. A module without a stored run says "Not measured" and nothing else.
import type { AccuracyModuleSummary, AccuracySummaryDto } from "@audit/shared";
import { NOT_MEASURED, basisText, corpusText, formatRunDate, measuredCount, measuredOnText, splitLabel, toolsText } from "@/lib/accuracy/format";

export function SyntheticNotice() {
  return (
    <div role="note" className="space-y-1 rounded-xl border border-findings-orange-200 bg-findings-orange-50 p-4 text-sm text-findings-orange-900">
      <p className="font-semibold">These numbers come from synthetic test cases. They are not a guarantee that a scan will find a problem.</p>
      <p>
        The test cases are small apps our own team wrote with issues planted on purpose, so real projects will probably do worse. A
        scan with no findings does not show that code has no problems.
      </p>
    </div>
  );
}

export function ModuleRow({ m }: { m: AccuracyModuleSummary }) {
  const heading = `${m.moduleId} ${m.name}`;
  if (m.status === "not_measured" || !m.total) {
    return (
      <li className="space-y-1 rounded-lg border border-slate-200 bg-white p-3">
        <p className="text-sm font-medium">{heading}</p>
        <p className="text-sm text-slate-800">{NOT_MEASURED}</p>
        {m.status === "measured" ? <p className="text-xs text-slate-700">A run is stored, but it has no total row for this module.</p> : null}
      </li>
    );
  }
  return (
    <li className="space-y-1 rounded-lg border border-slate-200 bg-white p-3">
      <p className="text-sm font-medium">{heading}</p>
      <p className="text-sm text-slate-900">{measuredOnText(m.total)}</p>
      <p className="text-xs text-slate-700">{basisText(m.total)}</p>
      {m.splits.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-slate-700">
          {m.splits.map((s) => (
            <li key={s.split}>{`${splitLabel(s.split)}: ${measuredOnText(s)}`}</li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-slate-700">{`Tools: ${toolsText(m)}. Run date: ${formatRunDate(m.runAt)} (UTC). Commit: ${m.gitSha ?? "unknown"}. ${corpusText(m)}.`}</p>
    </li>
  );
}

export function LimitationsList({ items }: { items: readonly string[] }) {
  return (
    <section aria-labelledby="accuracy-limits" className="space-y-2 rounded-xl border border-overview-blue-200 bg-white p-4">
      <h2 id="accuracy-limits" className="font-heading text-lg font-semibold">What these numbers do not tell you</h2>
      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-800">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </section>
  );
}

export function AccuracyTable({ data }: { data: AccuracySummaryDto }) {
  const n = measuredCount(data.modules);
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-800">{`Measured: ${n} of ${data.modules.length} modules. Each module is shown on its own; there is no combined figure.`}</p>
      <ul className="space-y-2">
        {data.modules.map((m) => (
          <ModuleRow key={m.moduleId} m={m} />
        ))}
      </ul>
      <LimitationsList items={data.limitations} />
    </div>
  );
}
