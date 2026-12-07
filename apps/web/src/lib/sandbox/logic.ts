// Pure rules for the Mode B (sandbox) page. No React, no network: safe to unit test.
// Vocabulary is the API's own (packages/shared/src/sandbox.ts). Nothing is invented: when the API does not say, we say "not reported".
import type { PhaseResult, SandboxGateStatusDto, SandboxRunDto, SandboxRunStatus } from "@audit/shared";

export type Outcome = "passed" | "failed" | "not_assessed" | "not_applicable" | "error";

export type GateLayerId = "flag" | "g4" | "optin" | "ack";
export interface GateLayer {
  id: GateLayerId;
  label: string;
  on: boolean;
  /** Plain-language meaning, shown whether the layer is on or off. */
  explain: string;
  /** Who can change it. */
  who: string;
}

export function gateLayers(g: SandboxGateStatusDto): GateLayer[] {
  return [
    {
      id: "flag",
      label: "Server switch (FEATURE_MODE_B_ENABLED)",
      on: g.flagEnabled,
      explain: "A switch set by whoever runs this service. It is off by default and cannot be changed from this page.",
      who: "The service operator",
    },
    {
      id: "g4",
      label: "Independent sandbox escape test (gate G4) recorded",
      on: g.g4ReportRecorded,
      explain:
        "An independent security tester must try to break out of the sandbox and deliver a written report, which the owner of the service then records. Until that happens the sandbox is not approved to run anyone's code.",
      who: "The service operator, after an independent tester reports",
    },
    {
      id: "optin",
      label: "Your organisation has allowed it (opt-in)",
      on: g.orgOptedIn,
      explain: "An owner of your organisation must choose to let the sandbox run your project's own build and tests. It is off by default.",
      who: "An organisation owner",
    },
    {
      id: "ack",
      label: "An owner acknowledged the current G4 report",
      on: g.orgAcknowledgedCurrentG4,
      explain: "An owner must confirm they read the current test report. A new report cancels earlier acknowledgements.",
      who: "An organisation owner",
    },
  ];
}

/** The first closed layer in the order the server checks them, or null when all four are on. */
export function firstClosedLayer(g: SandboxGateStatusDto): GateLayer | null {
  return gateLayers(g).find((l) => !l.on) ?? null;
}

/** True only when the server says allowed AND every layer is on (the UI never trusts a lone `allowed`). */
export function gateOpen(g: SandboxGateStatusDto | undefined): boolean {
  return !!g && g.allowed && gateLayers(g).every((l) => l.on);
}

export const NO_CODE_RUNS_TEXT = "No customer code runs unless all four gates are met.";

export const STATUS_LABEL: Record<SandboxRunStatus, string> = {
  queued: "Queued, not started",
  running: "Running",
  completed: "Finished",
  failed_phase: "A build or test step failed",
  timed_out: "Stopped: time limit reached",
  policy_violation: "Stopped: a sandbox limit was hit",
  refused: "Refused: the gate was closed, nothing ran",
  error: "Our infrastructure failed",
};

export const NOTE_LABEL: Record<string, string> = {
  no_junit_report: "No test report file was found",
  install_needs_network: "Install needed network access, which is off",
};

export function hasTestResults(run: Pick<SandboxRunDto, "tests">): boolean {
  return run.tests !== null && run.tests.total > 0;
}

/**
 * Five distinct outcomes. "passed" requires: status completed AND a parsed report with at least one test and no failures.
 * Exit code alone, a finished run, or an empty report never yields passed (docs/sandbox-gate-G4.md).
 */
export function runOutcome(run: Pick<SandboxRunDto, "status" | "tests">): Outcome {
  switch (run.status) {
    case "refused":
      return "not_applicable";
    case "error":
      return "error";
    case "failed_phase":
      return "failed";
    case "completed": {
      if (!hasTestResults(run)) return "not_assessed";
      const t = run.tests as NonNullable<typeof run.tests>;
      return t.failed > 0 || t.errored > 0 ? "failed" : "passed";
    }
    default:
      // queued, running, timed_out, policy_violation: no complete result, so nothing is claimed.
      return "not_assessed";
  }
}

export function outcomeReason(run: Pick<SandboxRunDto, "status" | "tests">): string {
  const o = runOutcome(run);
  if (o === "passed") return "A test report with at least one test and no failures was imported. Customer-attested.";
  if (o === "failed") return "A build or test step failed, or the report lists failures. This is about the customer's own code.";
  if (o === "not_applicable") return "The gate was closed when the run was claimed, so nothing was executed.";
  if (o === "error") return "Our infrastructure failed. This says nothing about the project's code.";
  if (run.status === "queued" || run.status === "running") return "The run has not finished.";
  if (run.status === "completed") return "The run finished but no test results were imported.";
  return "The run was stopped before a complete result existed.";
}

/** Sum of the recorded phase durations. null when no phase ran (no run time is reported, none is invented). */
export function runTimeMs(run: Pick<SandboxRunDto, "phaseResults">): number | null {
  const ran = run.phaseResults.filter((p) => p.outcome !== "skipped");
  if (ran.length === 0) return null;
  return ran.reduce((a, p) => a + p.durationMs, 0);
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return "not reported";
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** Plain-language limit hits derived ONLY from recorded phase outcomes / flags. The API does not say which resource. */
export function limitsHit(run: Pick<SandboxRunDto, "status" | "phaseResults" | "tests">): string[] {
  const out: string[] = [];
  if (run.phaseResults.some((p) => p.outcome === "timed_out") || run.status === "timed_out") out.push("Time limit (a step ran too long)");
  if (run.phaseResults.some((p) => p.outcome === "policy_violation") || run.status === "policy_violation")
    out.push("Sandbox limit (processes, memory, disk or output; the API does not say which)");
  if (run.phaseResults.some((p) => p.outcome === "output_truncated" || p.outputTruncated)) out.push("Output size cap (the rest of the output was dropped)");
  if (run.tests?.truncated) out.push("Test report was cut at the size cap");
  return out;
}

/** Exit reason: the status text plus, per phase, the exit code or why there is none. */
export function exitReason(run: Pick<SandboxRunDto, "status" | "phaseResults">): string {
  const base = STATUS_LABEL[run.status];
  const bad = run.phaseResults.find((p) => p.outcome === "nonzero_exit");
  if (bad) return `${base} (${bad.phase} exited with code ${bad.exitCode ?? "unknown"})`;
  return base;
}

export function phaseLine(p: PhaseResult): string {
  const code = p.exitCode === null ? "no exit code" : `exit code ${p.exitCode}`;
  return `${p.phase}: ${p.outcome.replace(/_/g, " ")}, ${code}, ${formatDuration(p.durationMs)}, network ${p.networkMode === "none" ? "off" : "registry proxy only"}`;
}

/** Display cap for logs on this page (the API already caps each phase at 16 KiB). */
export const LOG_DISPLAY_CHARS = 16 * 1024;

/**
 * Makes captured output safe to show as plain text: control characters (except newline and tab) become a visible
 * placeholder and the text is cut at the display cap. Never HTML: callers render the result as a React text child.
 */
export function plainLog(raw: string): { text: string; cut: boolean } {
  // eslint-disable-next-line no-control-regex
  const clean = raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "�");
  return clean.length > LOG_DISPLAY_CHARS ? { text: clean.slice(0, LOG_DISPLAY_CHARS), cut: true } : { text: clean, cut: false };
}

export function pct(hit: number, found: number): string {
  return found === 0 ? "none found" : `${((hit / found) * 100).toFixed(1)}% (${hit} of ${found})`;
}
