import type { SandboxRunDto } from "@audit/shared";
import { OutcomeBadge } from "../OutcomeBadge";
import {
  NOTE_LABEL,
  exitReason,
  formatDuration,
  hasTestResults,
  limitsHit,
  outcomeReason,
  pct,
  phaseLine,
  plainLog,
  runOutcome,
  runTimeMs,
} from "../../lib/sandbox/logic";

/** Captured output as plain text: a React text child inside <pre>, never HTML. */
export function LogText({ text, label }: { text: string; label: string }) {
  const { text: shown, cut } = plainLog(text);
  return (
    <div className="space-y-1">
      <pre aria-label={label} data-testid="log-text" className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900">
        {shown.length > 0 ? shown : "(no output captured)"}
      </pre>
      {cut ? <p className="text-xs text-slate-700">Shown cut at {shown.length} characters.</p> : null}
    </div>
  );
}

export function RunDetail({ run }: { run: SandboxRunDto }) {
  const outcome = runOutcome(run);
  const hit = limitsHit(run);
  const t = run.tests;
  return (
    <div className="space-y-5" data-testid="run-detail" data-outcome={outcome}>
      <section className="space-y-2 rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <OutcomeBadge outcome={outcome} reason={outcomeReason(run)} />
          <p className="text-sm">{outcomeReason(run)}</p>
        </div>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div><dt className="inline font-medium">Exit reason: </dt><dd className="inline">{exitReason(run)}</dd></div>
          <div><dt className="inline font-medium">Stack: </dt><dd className="inline">{run.stack}</dd></div>
          <div><dt className="inline font-medium">Requested: </dt><dd className="inline">{run.requestedAt}</dd></div>
          <div><dt className="inline font-medium">Finished: </dt><dd className="inline">{run.finishedAt ?? "not finished"}</dd></div>
          <div><dt className="inline font-medium">Run time: </dt><dd className="inline">{formatDuration(runTimeMs(run))}</dd></div>
          <div><dt className="inline font-medium">Isolation runtime: </dt><dd className="inline">{run.runtime ?? "not reported"}</dd></div>
          <div><dt className="inline font-medium">Steps requested: </dt><dd className="inline">{run.phases.join(", ")}</dd></div>
        </dl>
        <p className="text-sm" data-testid="limits-hit">
          Resource limits hit: {hit.length === 0 ? "none reported" : hit.join("; ")}
        </p>
        {run.notes.length > 0 ? (
          <ul className="list-disc pl-5 text-sm" data-testid="run-notes">
            {run.notes.map((n) => (
              <li key={n}>{NOTE_LABEL[n] ?? n}</li>
            ))}
          </ul>
        ) : null}
      </section>

      <section aria-labelledby="sb-tests" className="space-y-2 rounded-xl border border-slate-200 p-4" data-testid="test-results">
        <h2 id="sb-tests" className="font-heading text-lg font-semibold">Test results</h2>
        {!hasTestResults(run) || !t ? (
          <p className="rounded-lg border border-dashed border-slate-400 bg-white p-3 text-sm" data-testid="not-assessed">
            Not assessed: no test results were captured, so nothing is claimed about this project&apos;s tests. A finished run without results is not a pass.
          </p>
        ) : (
          <>
            <p className="text-sm" data-testid="tests-summary">
              {t.total} tests: {t.passed} passed, {t.failed} failed, {t.errored} errored, {t.skipped} skipped, in {formatDuration(t.durationMs)}.
            </p>
            <p className="text-xs text-slate-700">
              These numbers come from a report file written by the project&apos;s own code, so they are what the project reported, not an independent check.
            </p>
            {t.failedNames.length > 0 ? (
              <div>
                <p className="text-sm font-medium">Failing tests (names only{t.truncated ? ", list cut" : ""})</p>
                <ul className="list-disc pl-5 text-sm">
                  {t.failedNames.map((n, i) => (
                    <li key={`${i}-${n}`} className="break-all">{n}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </section>

      <section aria-labelledby="sb-cov" className="space-y-2 rounded-xl border border-slate-200 p-4" data-testid="coverage">
        <h2 id="sb-cov" className="font-heading text-lg font-semibold">Coverage</h2>
        {run.coverage ? (
          <ul className="text-sm">
            <li>Lines: {pct(run.coverage.linesHit, run.coverage.linesFound)}</li>
            <li>Branches: {pct(run.coverage.branchesHit, run.coverage.branchesFound)}</li>
            <li>Functions: {pct(run.coverage.functionsHit, run.coverage.functionsFound)}</li>
            <li>Files: {run.coverage.fileCount}</li>
          </ul>
        ) : (
          <p className="text-sm">No coverage file was imported, so there are no coverage numbers.</p>
        )}
      </section>

      <section aria-labelledby="sb-out" className="space-y-3 rounded-xl border border-slate-200 p-4">
        <h2 id="sb-out" className="font-heading text-lg font-semibold">Captured output (plain text, size-capped)</h2>
        <p className="text-xs text-slate-700">
          Only the end of each step&apos;s output is kept, secrets are masked on the host before it reaches us, and it is shown as text only.
        </p>
        {run.phaseResults.length === 0 ? (
          <p className="text-sm">No step ran, so there is no output.</p>
        ) : (
          run.phaseResults.map((p) => (
            <div key={p.phase} className="space-y-1" data-phase={p.phase}>
              <h3 className="text-sm font-semibold">{phaseLine(p)}</h3>
              {p.outputTruncated ? <p className="text-xs text-slate-700">Output was cut at the size cap; this is the tail.</p> : null}
              <LogText text={p.outputTail} label={`Output of the ${p.phase} step`} />
            </div>
          ))
        )}
      </section>
    </div>
  );
}
