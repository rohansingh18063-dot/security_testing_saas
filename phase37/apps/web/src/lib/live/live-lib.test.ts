// Written, not yet run.
import { describe, expect, it } from "vitest";
import { validateCaps, capsToInput } from "./caps-form";
import { formatCls, formatMs, formatRate, formatScore, isPartialStatus, NOT_MEASURED } from "./format";
import { actionLabel, gateNotices, liveScanningOpen, reasonCopy, refusalCopy, resultReasonCopy } from "./gates";
import { killSubmitState, typedConfirmationMatches } from "./kill-switch";
import { buildOptInBody } from "./opt-in";
import { classifyRun, environmentText, onlyEstimates, onlyMeasurements, splitRuns } from "./provenance";
import { a11yTotals, formatMetric, groupMeasurementsByPage, isPageSpeedMetric } from "./results";
import { run } from "./test-fixtures";
import type { LiveRunResultDto, LiveSettingsDto } from "./types";

const openSettings: LiveSettingsDto = {
  featureEnabled: true,
  optedIn: true,
  gateAcknowledged: true,
  ackVersion: "v1",
  ackText: "text",
  orgKillActive: false,
  globalKillActive: false,
};

describe("measured vs estimate never mixed", () => {
  it("measured needs host, environment (runner and tool version) and a valid date", () => {
    expect(classifyRun(run())).toBe("measured");
    expect(classifyRun(run({ host: "" }))).toBe("incomplete");
    expect(classifyRun(run({ measuredAt: "not a date" }))).toBe("incomplete");
    expect(classifyRun(run({ environment: { runner: "  ", toolVersion: "1" } }))).toBe("incomplete");
    expect(classifyRun(run({ environment: { runner: "r", toolVersion: "" } }))).toBe("incomplete");
  });

  it("killed, failed, unavailable and unknown statuses are never measured", () => {
    for (const status of ["killed", "failed", "unavailable", "brand_new"]) {
      expect(classifyRun(run({ status: status as LiveRunResultDto["status"] }))).toBe("not_run");
    }
    expect(classifyRun(run({ status: "aborted_error_rate" }))).toBe("measured");
  });

  it("a simulated-throttling run with numbers in measurements is not promoted", () => {
    const env = { runner: "r", toolVersion: "12", throttlingMethod: "simulate" as const };
    expect(classifyRun(run({ environment: env }))).toBe("incomplete");
    expect(classifyRun(run({ environment: env, measurements: [] }))).toBe("measured");
  });

  it("splits one tool's runs newest first and ignores other tools", () => {
    const s = splitRuns(
      [
        run({ id: "old", measuredAt: "2026-11-01T00:00:00Z" }),
        run({ id: "new" }),
        run({ id: "noenv", host: "" }),
        run({ id: "k", tool: "k6" }),
        run({ id: "dead", status: "killed" }),
      ],
      "lighthouse",
    );
    expect(s.shown.map((x) => x.run.id)).toEqual(["new", "dead", "old"]); // equal dates keep input order
    expect(s.shown.find((x) => x.run.id === "new")?.kind).toBe("measured");
    expect(s.shown.find((x) => x.run.id === "dead")?.kind).toBe("not_run");
    expect(s.shown.some((x) => x.run.id === "k")).toBe(false);
    expect(s.incomplete.map((x) => x.id)).toEqual(["noenv"]);
    expect(s.shown[0]!.run.id).toBe("new");
  });

  it("measurements and estimates are filtered by basis, never relabelled", () => {
    const m = onlyMeasurements([
      { basis: "measured", metric: "lcp_ms", value: 1, unit: "ms" },
      { basis: "estimate", metric: "lcp_ms", value: 2, unit: "ms" } as never,
    ]);
    expect(m.kept).toHaveLength(1);
    expect(m.dropped).toBe(1);
    const e = onlyEstimates([
      { basis: "estimate", metric: "lcp_ms", value: 1, unit: "ms", method: "lighthouse_simulated_throttling" },
      { basis: "measured", metric: "lcp_ms", value: 2, unit: "ms" } as never,
    ]);
    expect(e.kept).toHaveLength(1);
    expect(e.dropped).toBe(1);
  });

  it("environment text names runner, version, throttling and device and never needs an IP", () => {
    const t = environmentText(run().environment)!;
    expect(t).toContain("audit-worker container");
    expect(t).toContain("12.0.0");
    expect(t).toContain("no throttling");
    expect(t).toContain("mobile");
    expect(environmentText(null)).toBeNull();
  });
});

describe("result view helpers", () => {
  it("groups page-speed metrics by page and leaves load metrics out", () => {
    const g = groupMeasurementsByPage(
      [
        { basis: "measured", metric: "lcp_ms", value: 1800, unit: "ms", pagePath: "/" },
        { basis: "measured", metric: "performance_score", value: 91, unit: "score", pagePath: "/" },
        { basis: "measured", metric: "http_req_failed_rate", value: 0.1, unit: "ratio" },
      ],
      isPageSpeedMetric,
    );
    expect(g).toHaveLength(1);
    expect(g[0]!.rows.map((r) => r.metric)).toEqual(["performance_score", "lcp_ms"]);
    expect(g[0]!.rows[1]!.value).toBe("1.80 s");
  });
  it("formats by unit", () => {
    expect(formatMetric({ metric: "cls", value: 0.02, unit: "ratio" })).toBe("0.020");
    expect(formatMetric({ metric: "http_req_failed_rate", value: 0.012, unit: "ratio" })).toBe("1.2 %");
  });
  it("a page axe did not run on counts as not checked, never as clean", () => {
    const t = a11yTotals([
      { pagePath: "/", httpStatus: 200, depth: 0, axeViolations: 2, axeNodesAffected: 5 },
      { pagePath: "/x", httpStatus: 200, depth: 1, axeViolations: null, axeNodesAffected: null },
    ]);
    expect(t).toMatchObject({ pagesChecked: 1, pagesNotChecked: 1, pagesWithViolations: 1, violations: 2, nodesAffected: 5 });
  });
  it("reason codes map to plain copy, unknown ones stay generic", () => {
    expect(resultReasonCopy("live_refused_cooldown_active")).toContain("recently");
    expect(resultReasonCopy("no_live_target")).toContain("No live site");
    expect(resultReasonCopy("zzz")).toBe("A reason was recorded for this result.");
    expect(reasonCopy("opt_in_withdrawn")).toContain("turned live scanning off");
    expect(reasonCopy("not_found")).toContain("did not find");
    expect(actionLabel("kill_switch_on")).toContain("stop");
    expect(actionLabel("whatever")).toBe("Live action");
  });
});

describe("kill switch confirmation", () => {
  it("stop needs the word STOP (any case, trimmed)", () => {
    const base = { orgKillActive: false, globalKillActive: false, pending: false };
    expect(killSubmitState({ ...base, typed: "" }).canSubmit).toBe(false);
    expect(killSubmitState({ ...base, typed: "stoop" }).canSubmit).toBe(false);
    expect(killSubmitState({ ...base, typed: " stop " }).canSubmit).toBe(true);
    expect(typedConfirmationMatches("stop", "RESUME")).toBe(false);
  });

  it("resume needs RESUME, not STOP, and is blocked by the global switch", () => {
    const base = { orgKillActive: true, pending: false };
    expect(killSubmitState({ ...base, globalKillActive: false, typed: "STOP" }).canSubmit).toBe(false);
    expect(killSubmitState({ ...base, globalKillActive: false, typed: "resume" }).canSubmit).toBe(true);
    const blocked = killSubmitState({ ...base, globalKillActive: true, typed: "RESUME" });
    expect(blocked.canSubmit).toBe(false);
    expect(blocked.blockedBecause).toContain("platform-wide");
  });

  it("is disabled while a request is pending", () => {
    expect(killSubmitState({ orgKillActive: false, globalKillActive: false, typed: "STOP", pending: true }).canSubmit).toBe(false);
  });
});

describe("gate notices", () => {
  it("unknown settings are treated as off", () => {
    expect(gateNotices(undefined).map((n) => n.id)).toEqual(["unknown"]);
    expect(liveScanningOpen(undefined)).toBe(false);
  });

  it("default (everything off) lists every closed gate in API order", () => {
    const off: LiveSettingsDto = { ...openSettings, featureEnabled: false, optedIn: false, gateAcknowledged: false };
    expect(gateNotices(off).map((n) => n.id)).toEqual(["feature_off", "not_opted_in", "g5_not_acknowledged"]);
    expect(liveScanningOpen(off)).toBe(false);
  });

  it("kill switches show and close the gate", () => {
    const s: LiveSettingsDto = { ...openSettings, orgKillActive: true, globalKillActive: true };
    expect(gateNotices(s).map((n) => n.id)).toEqual(["global_kill", "org_kill"]);
    expect(liveScanningOpen(s)).toBe(false);
  });

  it("fully open has no banners", () => {
    expect(gateNotices(openSettings)).toEqual([]);
    expect(liveScanningOpen(openSettings)).toBe(true);
  });

  it("unknown refusal codes give a generic line", () => {
    expect(refusalCopy("brand_new_code")).toBe("The action was refused.");
    expect(refusalCopy("cooldown_active")).toContain("recently");
  });
});

describe("opt-in request", () => {
  it("enabling without accepting the agreement is refused", () => {
    const r = buildOptInBody({ ...openSettings, gateAcknowledged: false }, true, false);
    expect(r.ok).toBe(false);
  });
  it("enabling sends the version that was shown", () => {
    const r = buildOptInBody({ ...openSettings, gateAcknowledged: false }, true, true);
    expect(r).toEqual({ ok: true, body: { enabled: true, ackVersion: "v1", ackConfirmed: true } });
  });
  it("disabling needs nothing", () => {
    expect(buildOptInBody(openSettings, false, false)).toEqual({ ok: true, body: { enabled: false } });
  });
});

describe("limits form", () => {
  const current = { maxRps: 2, maxConcurrentUsers: 1, maxDurationSeconds: 120, maxTotalRequests: 100 };
  it("accepts lower values and reports only what changed", () => {
    const input = { ...capsToInput(current), maxRps: "1" };
    const v = validateCaps(input, current);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.changed).toEqual({ maxRps: 1 });
  });
  it("refuses values above the platform ceiling instead of clamping", () => {
    const v = validateCaps({ ...capsToInput(current), maxRps: "21" }, current);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.errors.maxRps).toContain("platform limit");
  });
  it("refuses non-numbers", () => {
    const v = validateCaps({ ...capsToInput(current), maxTotalRequests: "1e3" }, current);
    expect(v.ok).toBe(false);
  });
});

describe("formatting never invents numbers", () => {
  it("missing values read Not measured, not 0", () => {
    expect(formatMs(null)).toBe(NOT_MEASURED);
    expect(formatScore(null)).toBe(NOT_MEASURED);
    expect(formatCls(undefined)).toBe(NOT_MEASURED);
    expect(formatRate(null)).toBe(NOT_MEASURED);
    expect(formatMs(0)).toBe("0 ms");
  });
  it("only a completed load run is not partial", () => {
    expect(isPartialStatus("completed")).toBe(false);
    expect(isPartialStatus("aborted_error_rate")).toBe(true);
    expect(isPartialStatus(null)).toBe(true);
  });
});
