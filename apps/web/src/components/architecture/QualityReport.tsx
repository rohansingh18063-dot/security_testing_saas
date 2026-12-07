"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import type { CoverageResponse } from "@audit/shared";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { OutcomeBadge } from "@/components/OutcomeBadge";
import { ApiError } from "@/lib/api-client";
import { useAuditCoverage, useCodeQuality } from "@/lib/architecture-api";
import { moduleCheckState, type CheckState } from "./architecture-view";
import { CheckStatePanel } from "./CheckStatePanel";
import {
  describeCycle,
  listCountText,
  listState,
  QUALITY_CHECK_IDS,
  sortComplexFunctions,
  sortCycles,
  sortLargeFiles,
  type ListState,
} from "./quality-view";

const PAGE = 25;
const EXPECTED = [
  { checkId: QUALITY_CHECK_IDS.metrics, name: "Code size and complexity metrics" },
  { checkId: QUALITY_CHECK_IDS.cycles, name: "Circular dependencies" },
];

/** Code quality (module 09) for one finished audit. Suggestions only; never claims bugs. */
export function QualityReport({ auditId }: { auditId: string }) {
  const coverage = useAuditCoverage(auditId);
  const metricsState = coverage.data ? checkOf(coverage.data, QUALITY_CHECK_IDS.metrics) : null;
  const cyclesState = coverage.data ? checkOf(coverage.data, QUALITY_CHECK_IDS.cycles) : null;
  const anyPassed =
    (metricsState?.kind === "check" && metricsState.outcome === "passed") ||
    (cyclesState?.kind === "check" && cyclesState.outcome === "passed");
  const quality = useCodeQuality(auditId, anyPassed);

  if (coverage.isPending) {
    return <div role="status" aria-label="Loading audit results" className="h-32 animate-pulse rounded-xl bg-architecture-indigo-50" />;
  }
  if (coverage.error || !metricsState || !cyclesState) {
    return <ErrorNotice title="Could not load the audit results" error={coverage.error} onRetry={() => void coverage.refetch()} />;
  }
  if (metricsState.kind === "module_not_in_audit") {
    return <CheckStatePanel state={metricsState} moduleName="Code quality" />;
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby="quality-checks-title" className="space-y-2">
        <h2 id="quality-checks-title" className="font-heading text-lg font-semibold">
          Checks
        </h2>
        <ul className="divide-y divide-slate-200 rounded-xl border border-architecture-indigo-200">
          {[metricsState, cyclesState].map((s, i) =>
            s.kind === "check" ? (
              <li key={i} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div>
                  <p className="font-medium">{s.name === EXPECTED[i]!.checkId ? EXPECTED[i]!.name : s.name}</p>
                  {s.reason ? <p className="text-sm text-slate-700">{s.reason}</p> : null}
                </div>
                <OutcomeBadge outcome={s.outcome} reason={s.reasonCode ?? undefined} />
              </li>
            ) : null,
          )}
        </ul>
      </section>

      <p role="note" className="rounded-xl border border-architecture-indigo-200 bg-architecture-indigo-50 p-3 text-sm text-architecture-indigo-900">
        These are suggestions, not bugs. Big files, long functions and circular imports make code harder to read and
        change, but none of them means the code is broken or unsafe.
      </p>

      {!anyPassed ? (
        <p className="text-sm text-slate-700">
          No lists are shown because neither check finished. Not assessed is not the same as passed.
        </p>
      ) : quality.isPending ? (
        <div role="status" aria-label="Loading code quality results" className="h-32 animate-pulse rounded-xl bg-architecture-indigo-50" />
      ) : quality.error ? (
        quality.error instanceof ApiError && quality.error.status === 404 ? (
          <p className="text-sm text-slate-700">
            The audit says the checks finished, but no metrics were stored for it. Run a new audit to try again.
          </p>
        ) : (
          <ErrorNotice title="Could not load code quality results" error={quality.error} onRetry={() => void quality.refetch()} />
        )
      ) : (
        <Lists
          data={quality.data}
          metricsOutcome={metricsState.outcome}
          cyclesOutcome={cyclesState.kind === "check" ? cyclesState.outcome : "not_assessed"}
        />
      )}
    </div>
  );
}

function checkOf(cov: CoverageResponse, checkId: string): CheckState {
  return moduleCheckState(cov, "09", checkId);
}

function Lists({
  data,
  metricsOutcome,
  cyclesOutcome,
}: {
  data: NonNullable<ReturnType<typeof useCodeQuality>["data"]>;
  metricsOutcome: Parameters<typeof listState>[0];
  cyclesOutcome: Parameters<typeof listState>[0];
}) {
  const m = data.metrics;
  const large = listState(metricsOutcome, sortLargeFiles(m.largeFiles));
  const complex = listState(metricsOutcome, sortComplexFunctions(m.complexFunctions));
  const cycles = listState(cyclesOutcome, sortCycles(m.circularDependencies));
  const orphans = listState(cyclesOutcome, [...m.orphanModules].sort());

  return (
    <div className="space-y-6">
      {data.truncated ? (
        <p role="note" className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-3 text-sm text-performance-amber-900">
          The scan reached its size limit, so these lists may be incomplete.
        </p>
      ) : null}
      {metricsOutcome === "passed" ? (
        <p className="text-sm text-slate-700">
          {m.filesAnalysed} source file{m.filesAnalysed === 1 ? "" : "s"} analysed. Files in languages the analyser does
          not read are not counted.
        </p>
      ) : null}

      <Section
        id="large-files"
        title="Very large files"
        explain="Files with a lot of lines are hard to read and tend to collect unrelated code. Splitting them can help, but only if it makes sense for your project."
        state={large}
        noneText="No very large files found in the files analysed."
        render={(items, shown) =>
          items.slice(0, shown).map((f) => (
            <li key={f.file} className="flex flex-wrap justify-between gap-2 px-4 py-2 text-sm">
              <span className="break-all">{f.file}</span>
              <span className="text-slate-700">{f.lines} lines</span>
            </li>
          ))
        }
      />
      <Section
        id="complex-functions"
        title="Very complex functions"
        explain="The number counts the branches in a function (if, loops, cases). A high number means many paths to follow when reading or testing it. It is a hint about readability, not a sign of a bug."
        state={complex}
        noneText="No very complex functions found in the files analysed."
        render={(items, shown) =>
          items.slice(0, shown).map((f) => (
            <li key={`${f.file}\u0000${f.name}`} className="flex flex-wrap justify-between gap-2 px-4 py-2 text-sm">
              <span className="break-all">
                {f.name} <span className="text-slate-600">in {f.file}</span>
              </span>
              <span className="text-slate-700">complexity {f.complexity}</span>
            </li>
          ))
        }
      />
      <Section
        id="cycles"
        title="Circular dependencies"
        explain="Files that import each other in a loop. They can make changes ripple unexpectedly and can cause start-up problems in some setups. Each line below is one loop."
        state={cycles}
        noneText="No circular dependencies found in the files analysed."
        render={(items, shown) =>
          items.slice(0, shown).map((c, i) => (
            <li key={i} className="px-4 py-2 text-sm break-all">
              {describeCycle(c)}
            </li>
          ))
        }
      />
      <Section
        id="orphans"
        title="Files nothing else imports"
        explain="Files that no other analysed file imports. Many are fine (entry points, tests, scripts, config), and some may be leftover code. Only a person who knows the project can tell which."
        state={orphans}
        noneText="Every analysed file is imported by something else, or is an entry point."
        render={(items, shown) =>
          items.slice(0, shown).map((f) => (
            <li key={f} className="px-4 py-2 text-sm break-all">
              {f}
            </li>
          ))
        }
      />
    </div>
  );
}

function Section<T>({
  id,
  title,
  explain,
  state,
  noneText,
  render,
}: {
  id: string;
  title: string;
  explain: string;
  state: ListState<T>;
  noneText: string;
  render: (items: T[], shown: number) => ReactNode;
}) {
  const [shown, setShown] = useState(PAGE);
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-2">
      <h2 id={`${id}-title`} className="font-heading text-lg font-semibold">
        {title}
        {state.kind === "items" ? <span className="ml-2 text-sm font-normal text-slate-700">({listCountText(Math.min(shown, state.items.length), state.items.length)})</span> : null}
      </h2>
      <p className="text-sm text-slate-700">{explain}</p>
      {state.kind === "not_assessed" ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-slate-400 p-3 text-sm">
          <OutcomeBadge outcome={state.outcome} />
          <span>This list is not available because the check behind it did not finish. It is not a pass.</span>
        </div>
      ) : state.kind === "none" ? (
        <p className="text-sm font-medium">{noneText}</p>
      ) : (
        <>
          <ul className="divide-y divide-slate-200 rounded-xl border border-architecture-indigo-200">{render(state.items, shown)}</ul>
          {shown < state.items.length ? (
            <button
              type="button"
              onClick={() => setShown((n) => n + PAGE)}
              className="min-h-[44px] rounded-lg border border-architecture-indigo-200 px-4 text-sm font-medium text-architecture-indigo-700 hover:bg-architecture-indigo-50 focus:outline-none focus:ring-2 focus:ring-architecture-indigo-700"
            >
              Show more
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
