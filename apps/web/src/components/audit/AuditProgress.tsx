"use client";

import { RETRY, isTerminalAudit, type AuditDto, type AuditModuleDto } from "@audit/shared";
import { useEffect, useState } from "react";
import { OutcomeBadge, type Outcome } from "@/components/OutcomeBadge";
import { AuditStatusChip } from "./AuditStatusChip";
import { elapsedSeconds, formatElapsed } from "./format-elapsed";
import { GROUP_LABEL, GROUP_ORDER, groupModules } from "./group-modules";

/** Statuses that map onto the five-state OutcomeBadge. Others get a neutral state chip. */
const OUTCOME_OF: Partial<Record<AuditModuleDto["status"], Outcome>> = {
  not_assessed: "not_assessed",
  not_applicable: "not_applicable",
  error: "error",
};

const STATE_LABEL: Record<AuditModuleDto["status"], string> = {
  pending: "Waiting",
  running: "Running",
  // "Completed" is deliberately not "Passed": a verdict needs findings, which come with the scanners.
  completed: "Completed",
  not_assessed: "Not assessed",
  not_applicable: "Not applicable",
  error: "Error",
  skipped: "Skipped",
  cancelled: "Cancelled",
};

function StateChip({ module }: { module: AuditModuleDto }) {
  const outcome = OUTCOME_OF[module.status];
  if (outcome) return <OutcomeBadge outcome={outcome} reason={module.reasonCode ?? undefined} />;
  const running = module.status === "running";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
        running
          ? "border-audits-violet-700 bg-audits-violet-100 text-audits-violet-900"
          : "border-slate-300 bg-slate-50 text-slate-800"
      }`}
    >
      <span aria-hidden="true">{running ? "▶" : module.status === "completed" ? "✓" : "•"}</span>
      {STATE_LABEL[module.status]}
    </span>
  );
}

/** Plain-language reason shown under a module; never blank for a module that did not run. */
function reasonText(m: AuditModuleDto): string | null {
  if (m.reason) return m.reason;
  if (m.status === "cancelled") return "Cancelled before it ran.";
  if (m.status === "skipped") return "Skipped.";
  if (m.status === "error") return "This module hit an error and could not finish.";
  if (m.status === "not_assessed") return "This module was not checked.";
  return null;
}

export function ModuleCard({
  module,
  retryAttempt,
  nowMs,
}: {
  module: AuditModuleDto;
  /** From module.retrying events; shown only while the module is not finished. */
  retryAttempt?: number;
  nowMs: number;
}) {
  const reason = reasonText(module);
  const running = module.status === "running";
  const secs = running ? elapsedSeconds(module.startedAt, null, nowMs) : null;
  const showRetry = retryAttempt !== undefined && (module.status === "pending" || running);
  return (
    <li className="rounded-lg border border-audits-violet-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-medium">{module.name}</span>
          <span className="ml-2 text-xs text-slate-600">Module {module.moduleId}</span>
        </div>
        <StateChip module={module} />
      </div>
      {reason ? <p className="mt-1 text-sm text-slate-700">{reason}</p> : null}
      {showRetry ? (
        <p className="mt-1 text-sm text-performance-amber-900">
          Retrying (attempt {Math.min(retryAttempt, RETRY.maxAttempts)} of {RETRY.maxAttempts})
        </p>
      ) : null}
      {secs !== null ? <p className="mt-1 text-xs text-slate-600">Running for {formatElapsed(secs)}</p> : null}
    </li>
  );
}

export function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div>
      <progress
        aria-label="Audit progress"
        aria-valuetext={`${done} of ${total} modules finished (${pct}%)`}
        value={done}
        max={Math.max(total, 1)}
        className="h-3 w-full appearance-none overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-audits-violet-100 [&::-webkit-progress-value]:bg-audits-violet-700 [&::-moz-progress-bar]:bg-audits-violet-700"
      />
      <p className="mt-1 text-sm text-slate-700">
        {done} of {total} modules finished
      </p>
    </div>
  );
}

export function AuditProgress({
  audit,
  retries,
  onCancel,
}: {
  audit: AuditDto;
  /** moduleId -> attempt number, derived from module.retrying events. */
  retries: Readonly<Record<string, number>>;
  onCancel: () => void;
}) {
  const terminal = isTerminalAudit(audit.status);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (terminal) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [terminal]);

  const total = elapsedSeconds(audit.startedAt ?? audit.createdAt, audit.finishedAt, nowMs);
  const groups = groupModules(audit.modules);
  const cancelling = audit.cancelRequested && !terminal;

  return (
    <div className="space-y-6">
      <section aria-labelledby="progress-title" className="space-y-3 rounded-xl border border-audits-violet-200 bg-audits-violet-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="progress-title" className="font-heading text-lg font-semibold text-audits-violet-900">
              Audit progress
            </h2>
            <AuditStatusChip status={audit.status} />
            {total !== null ? (
              <span className="text-sm text-slate-700">
                {terminal ? "Took" : "Elapsed"} {formatElapsed(total)}
              </span>
            ) : null}
          </div>
          {!terminal ? (
            <button
              type="button"
              onClick={onCancel}
              disabled={cancelling}
              className="min-h-[44px] rounded-lg border border-security-rose-700 px-4 text-sm font-medium text-security-rose-900 hover:bg-security-rose-50 disabled:opacity-60"
            >
              {cancelling ? "Cancelling..." : "Cancel audit"}
            </button>
          ) : null}
        </div>
        <ProgressBar done={audit.progress.done} total={audit.progress.total} />
      </section>

      {audit.status === "completed_partial" ? (
        <div role="note" className="rounded-xl border border-dashed border-slate-500 bg-white p-4 text-sm font-medium text-slate-900">
          Partial assessment: modules marked Not assessed were not checked - this is not a clean result.
        </div>
      ) : null}
      {audit.status === "failed" ? (
        <div role="alert" className="rounded-xl border border-security-rose-200 bg-security-rose-50 p-4 text-sm text-security-rose-900">
          The audit failed before it could finish. Nothing here should be read as a pass.
        </div>
      ) : null}

      {GROUP_ORDER.map((key) => {
        const items = groups[key];
        if (items.length === 0) return null;
        const headingId = `group-${key}`;
        return (
          <section key={key} aria-labelledby={headingId} className="space-y-2">
            <h3 id={headingId} className="text-sm font-semibold text-slate-900">
              {GROUP_LABEL[key]} ({items.length})
            </h3>
            <ul className="space-y-2">
              {items.map((m) => (
                <ModuleCard key={m.moduleId} module={m} retryAttempt={retries[m.moduleId]} nowMs={nowMs} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
