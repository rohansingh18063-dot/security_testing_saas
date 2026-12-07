// Relative imports only. Uses react-dom/server so no DOM test library is needed.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SandboxGateStatusDto, SandboxRunDto } from "@audit/shared";
import { runOutcome } from "../../lib/sandbox/logic";
import { GateStatus } from "./GateStatus";
import { RunDetail } from "./RunDetail";
import { RunList } from "./RunList";

const gate = (o: Partial<SandboxGateStatusDto> = {}): SandboxGateStatusDto => ({
  flagEnabled: false,
  g4ReportRecorded: false,
  orgOptedIn: false,
  orgAcknowledgedCurrentG4: false,
  allowed: false,
  reason: "closed",
  notice: "n",
  ...o,
});

const run = (o: Partial<SandboxRunDto> = {}): SandboxRunDto => ({
  id: "r1",
  projectId: "p1",
  snapshotId: "s1",
  stack: "node-npm",
  phases: ["test"],
  status: "completed",
  requestedAt: "2026-01-01T00:00:00Z",
  finishedAt: "2026-01-01T00:01:00Z",
  runtime: "gvisor",
  phaseResults: [],
  tests: null,
  coverage: null,
  notes: [],
  ...o,
});

const tests = (o: object = {}) => ({ format: "junit" as const, total: 3, passed: 3, failed: 0, errored: 0, skipped: 0, durationMs: 1200, failedNames: [], truncated: false, ...o });

describe("gate status", () => {
  it("always says not approved and that no code runs unless all gates are met", () => {
    const html = renderToStaticMarkup(<GateStatus gate={gate()} />);
    expect(html).toContain("NOT approved");
    expect(html).toContain("No customer code runs unless all four gates are met.");
  });
  it("flag off", () => {
    const html = renderToStaticMarkup(<GateStatus gate={gate()} />);
    expect(html).toContain('data-gate="flag" data-on="no"');
    expect(html).toContain("first closed gate is: Server switch");
  });
  it("G4 not recorded", () => {
    const html = renderToStaticMarkup(<GateStatus gate={gate({ flagEnabled: true })} />);
    expect(html).toContain('data-gate="g4" data-on="no"');
    expect(html).toContain("first closed gate is: Independent sandbox escape test");
  });
  it("org not opted in", () => {
    const html = renderToStaticMarkup(<GateStatus gate={gate({ flagEnabled: true, g4ReportRecorded: true })} />);
    expect(html).toContain('data-gate="optin" data-on="no"');
    expect(html).toContain("first closed gate is: Your organisation has allowed it");
  });
  it("G4 report not acknowledged", () => {
    const html = renderToStaticMarkup(<GateStatus gate={gate({ flagEnabled: true, g4ReportRecorded: true, orgOptedIn: true })} />);
    expect(html).toContain('data-gate="ack" data-on="no"');
    expect(html).toContain('data-open="no"');
  });
  it("all met opens only when every layer is on; a lone allowed=true is not trusted", () => {
    const all = { flagEnabled: true, g4ReportRecorded: true, orgOptedIn: true, orgAcknowledgedCurrentG4: true };
    expect(renderToStaticMarkup(<GateStatus gate={gate({ ...all, allowed: true })} />)).toContain('data-open="yes"');
    expect(renderToStaticMarkup(<GateStatus gate={gate({ allowed: true })} />)).toContain('data-open="no"');
  });
  it("unloaded status claims nothing is on", () => {
    const html = renderToStaticMarkup(<GateStatus gate={undefined} />);
    expect(html).toContain('data-gate="unknown"');
    expect(html).not.toContain("data-on=\"yes\"");
  });
});

describe("run output is plain text", () => {
  it("escapes markup in logs and never emits it as elements", () => {
    const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    const html = renderToStaticMarkup(
      <RunDetail run={run({ status: "failed_phase", phaseResults: [{ phase: "test", exitCode: 1, outcome: "nonzero_exit", durationMs: 10, networkMode: "none", outputTail: evil, outputTruncated: true }] })} />,
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("<pre");
  });
  it("replaces control characters", () => {
    const html = renderToStaticMarkup(
      <RunDetail run={run({ phaseResults: [{ phase: "test", exitCode: 0, outcome: "ok", durationMs: 1, networkMode: "none", outputTail: "a\u001b[31mb", outputTruncated: false }] })} />,
    );
    expect(html).not.toContain("\u001b");
  });
});

describe("no passed look without results", () => {
  it("a finished run with no tests is not assessed", () => {
    expect(runOutcome(run())).toBe("not_assessed");
    const html = renderToStaticMarkup(<RunDetail run={run()} />);
    expect(html).toContain('data-outcome="not_assessed"');
    expect(html).toContain('data-testid="not-assessed"');
    expect(html).not.toContain("Passed");
    expect(html).not.toContain('data-outcome="passed"');
  });
  it("a report with zero tests is not assessed", () => {
    expect(runOutcome(run({ tests: tests({ total: 0, passed: 0 }) }))).toBe("not_assessed");
  });
  it("timed out or limit hit with passing numbers is still not passed", () => {
    expect(runOutcome(run({ status: "timed_out", tests: tests() }))).toBe("not_assessed");
    expect(runOutcome(run({ status: "policy_violation", tests: tests() }))).toBe("not_assessed");
  });
  it("passed needs a completed run and at least one test with no failures", () => {
    expect(runOutcome(run({ tests: tests() }))).toBe("passed");
    expect(runOutcome(run({ tests: tests({ failed: 1, passed: 2 }) }))).toBe("failed");
  });
  it("five outcomes are distinct", () => {
    const set = new Set([
      runOutcome(run({ tests: tests() })),
      runOutcome(run({ status: "failed_phase" })),
      runOutcome(run()),
      runOutcome(run({ status: "refused" })),
      runOutcome(run({ status: "error" })),
    ]);
    expect(set.size).toBe(5);
  });
  it("coverage only when imported", () => {
    expect(renderToStaticMarkup(<RunDetail run={run()} />)).toContain("no coverage numbers");
    const cov = { format: "lcov" as const, linesFound: 10, linesHit: 5, branchesFound: 0, branchesHit: 0, functionsFound: 2, functionsHit: 2, fileCount: 1 };
    expect(renderToStaticMarkup(<RunDetail run={run({ tests: tests(), coverage: cov })} />)).toContain("50.0% (5 of 10)");
  });
  it("list shows limits hit and no passed badge for an empty completed run", () => {
    const html = renderToStaticMarkup(
      <RunList runs={[run({ status: "policy_violation", phaseResults: [{ phase: "test", exitCode: null, outcome: "policy_violation", durationMs: 5, networkMode: "none", outputTail: "", outputTruncated: false }] })]} />,
    );
    expect(html).toContain("Sandbox limit");
    expect(html).not.toContain('data-outcome="passed"');
  });
});
