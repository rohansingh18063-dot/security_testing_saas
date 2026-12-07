// Written, not yet run. react-dom/server only, so no DOM test library is needed.
// Fixtures follow the staged 5b contract (LiveRunResultDto from packages/shared/src/live-results.ts).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { run } from "@/lib/live/test-fixtures";
import type { LiveRunResultDto, LiveSettingsDto } from "@/lib/live/types";
import { A11yLivePanel } from "./A11yLivePanel";
import { EstimatesPanel } from "./EstimatesPanel";
import { GateBanners } from "./GateBanners";
import { KillSwitchForm } from "./KillSwitchPanel";
import { LighthousePanel } from "./LighthousePanel";
import { LoadPanel } from "./LoadPanel";
import { ZapPanel } from "./ZapPanel";

const noop = () => {};

describe("Lighthouse panel", () => {
  const lh = (over: Partial<LiveRunResultDto> = {}) =>
    run({
      measurements: [
        { basis: "measured", metric: "lcp_ms", value: 1800, unit: "ms", pagePath: "/" },
        { basis: "measured", metric: "performance_score", value: 91, unit: "score", pagePath: "/" },
      ],
      ...over,
    });

  it("labels a complete run MEASURED with site, environment and date", () => {
    const html = renderToStaticMarkup(<LighthousePanel runs={[lh()]} />);
    expect(html).toContain("MEASURED");
    expect(html).toContain("www.example.com");
    expect(html).toContain("audit-worker container");
    expect(html).toContain("Taken:");
    expect(html).toContain("1.80 s");
    expect(html).toContain("not your visitors");
  });

  it("a run without a valid date or environment is not shown as measured", () => {
    for (const bad of [{ measuredAt: "nope" }, { environment: { runner: "", toolVersion: "1" } }, { host: "" }]) {
      const html = renderToStaticMarkup(<LighthousePanel runs={[lh(bad)]} />);
      expect(html).not.toContain("MEASURED");
      expect(html).not.toContain("1.80 s");
      expect(html).toContain('data-testid="incomplete-notice"');
      expect(html).toContain('data-testid="lighthouse-empty"');
    }
  });

  it("a killed run shows its reason and no numbers, even if numbers arrive", () => {
    const html = renderToStaticMarkup(<LighthousePanel runs={[lh({ status: "killed", reasonCode: "kill_switch_org" })]} />);
    expect(html).toContain('data-testid="not-run"');
    expect(html).toContain("Not measured");
    expect(html).toContain("Not run is not the same as passed");
    expect(html).not.toContain("MEASURED");
    expect(html).not.toContain("1.80 s");
    expect(html).not.toContain("Performance score");
  });

  it("an estimate that arrives inside measurements is dropped, not relabelled", () => {
    const html = renderToStaticMarkup(
      <LighthousePanel runs={[lh({ measurements: [{ basis: "estimate", metric: "lcp_ms", value: 9999, unit: "ms" } as never] })]} />,
    );
    expect(html).not.toContain("10.00 s");
    expect(html).toContain('data-testid="dropped-notice"');
    expect(html).toContain('data-testid="lighthouse-no-numbers"');
    expect(html).not.toContain("MEASURED");
  });

  it("a simulated-throttling run with measured numbers is held back", () => {
    const html = renderToStaticMarkup(<LighthousePanel runs={[lh({ environment: { runner: "r", toolVersion: "12", throttlingMethod: "simulate" } })]} />);
    expect(html).not.toContain("MEASURED");
    expect(html).toContain('data-testid="incomplete-notice"');
  });

  it("page paths from the target render as text", () => {
    const html = renderToStaticMarkup(
      <LighthousePanel runs={[lh({ measurements: [{ basis: "measured", metric: "lcp_ms", value: 5, unit: "ms", pagePath: "/<img src=x onerror=alert(1)>" }] })]} />,
    );
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

describe("Estimates panel", () => {
  const withEst = (over: Partial<LiveRunResultDto> = {}) =>
    run({
      measurements: [],
      estimates: [{ basis: "estimate", metric: "lcp_ms", value: 4200, unit: "ms", method: "lighthouse_simulated_throttling", pagePath: "/" }],
      ...over,
    });

  it("is labelled ESTIMATE and never MEASURED", () => {
    const html = renderToStaticMarkup(<EstimatesPanel runs={[withEst()]} />);
    expect(html).toContain("ESTIMATE modelled");
    expect(html).toContain("4.20 s (estimate)");
    expect(html).not.toContain("MEASURED");
  });

  it("an item claiming to be measured inside estimates is dropped", () => {
    const html = renderToStaticMarkup(
      <EstimatesPanel runs={[withEst({ estimates: [{ basis: "measured", metric: "lcp_ms", value: 777, unit: "ms" } as never] })]} />,
    );
    expect(html).not.toContain("777");
    expect(html).toContain('data-testid="estimates-empty"');
  });

  it("runs that did not finish contribute no estimates", () => {
    const html = renderToStaticMarkup(<EstimatesPanel runs={[withEst({ status: "killed" })]} />);
    expect(html).toContain('data-testid="estimates-empty"');
  });

  it("estimates never appear in the measured Lighthouse panel", () => {
    const html = renderToStaticMarkup(<LighthousePanel runs={[withEst()]} />);
    expect(html).not.toContain("4.20 s");
    expect(html).toContain('data-testid="lighthouse-no-numbers"');
    expect(html).not.toContain("MEASURED");
  });
});

describe("Load panel", () => {
  const load = (over: Partial<LiveRunResultDto> = {}) =>
    run({
      tool: "k6",
      measurements: [],
      load: {
        vusMax: 5,
        durationSeconds: 60,
        requestsTotal: 1500,
        requestsPerSecond: 8.2,
        errorRate: 0.012,
        p50Ms: 120,
        p95Ms: 480,
        p99Ms: null,
        caps: { maxRps: 10, maxConcurrentUsers: 5, maxDurationSeconds: 180, maxTotalRequests: 2000 },
        abortedOnErrorRate: false,
      },
      ...over,
    });

  it("shows the caps from the run and the percentiles; null reads Not measured", () => {
    const html = renderToStaticMarkup(<LoadPanel runs={[load()]} />);
    expect(html).toContain("MEASURED");
    expect(html).toContain("Limits used for this run");
    expect(html).toContain("2,000");
    expect(html).toContain("480 ms");
    expect(html).toContain("1.2 %");
    expect(html).toContain("Not measured");
    expect(html).not.toContain('data-testid="partial-run"');
  });

  it("aborted_error_rate is flagged partial", () => {
    const html = renderToStaticMarkup(<LoadPanel runs={[load({ status: "aborted_error_rate" })]} />);
    expect(html).toContain('data-testid="partial-run"');
    expect(html).toContain("too many requests failed");
  });

  it("a killed load run shows no figures", () => {
    const html = renderToStaticMarkup(<LoadPanel runs={[load({ status: "killed", reasonCode: "kill_switch_global" })]} />);
    expect(html).toContain('data-testid="not-run"');
    expect(html).not.toContain("480 ms");
    expect(html).toContain("platform-wide stop");
  });

  it("ignores runs of other tools", () => {
    const html = renderToStaticMarkup(<LoadPanel runs={[load({ tool: "lighthouse" })]} />);
    expect(html).toContain('data-testid="load-empty"');
  });
});

describe("ZAP panel", () => {
  const zap = (over: Partial<LiveRunResultDto> = {}) => run({ tool: "zap_baseline", measurements: [], ...over });

  it("a completed run never claims the site is clear or secure", () => {
    const html = renderToStaticMarkup(<ZapPanel runs={[zap()]} />);
    expect(html).toContain("MEASURED");
    expect(html).toContain("module 07");
    expect(html).toContain("cannot prove the site is secure");
    expect(html).not.toContain("No issues found");
  });

  it("a partial run says absence of an alert means nothing", () => {
    const html = renderToStaticMarkup(<ZapPanel runs={[zap({ status: "aborted_error_rate" })]} />);
    expect(html).toContain('data-testid="zap-partial"');
    expect(html).not.toContain('data-testid="zap-completed"');
  });

  it("failed and unavailable runs are not-run records", () => {
    for (const status of ["failed", "unavailable"] as const) {
      const html = renderToStaticMarkup(<ZapPanel runs={[zap({ status, reasonCode: "image_missing" })]} />);
      expect(html).toContain('data-testid="not-run"');
      expect(html).not.toContain("MEASURED");
    }
  });
});

describe("Accessibility panel", () => {
  const ax = (over: Partial<LiveRunResultDto> = {}) =>
    run({
      tool: "playwright_axe",
      measurements: [],
      pages: [
        { pagePath: "/", httpStatus: 200, depth: 0, axeViolations: 2, axeNodesAffected: 5 },
        { pagePath: "/skipped", httpStatus: 200, depth: 1, axeViolations: null, axeNodesAffected: null },
      ],
      ...over,
    });

  it("lists per-page counts and reports unchecked pages as not checked, not zero", () => {
    const html = renderToStaticMarkup(<A11yLivePanel runs={[ax()]} />);
    expect(html).toContain("MEASURED");
    expect(html).toContain("1 page checked");
    expect(html).toContain("1 page not checked");
    expect(html).toContain("Not checked");
    expect(html).toContain("not a statement that the site is accessible");
  });

  it("a killed run shows no counts", () => {
    const html = renderToStaticMarkup(<A11yLivePanel runs={[ax({ status: "killed" })]} />);
    expect(html).toContain('data-testid="not-run"');
    expect(html).not.toContain("rule failure");
  });
});

describe("Gate banners", () => {
  const off: LiveSettingsDto = {
    featureEnabled: false,
    optedIn: false,
    gateAcknowledged: false,
    ackVersion: "v1",
    ackText: "t",
    orgKillActive: false,
    globalKillActive: false,
  };
  it("shows feature-off, not-opted-in and agreement banners by default", () => {
    const html = renderToStaticMarkup(<GateBanners settings={off} />);
    expect(html).toContain('data-gate="feature_off"');
    expect(html).toContain('data-gate="not_opted_in"');
    expect(html).toContain('data-gate="g5_not_acknowledged"');
  });
  it("feature-off copy does not promise that sites can be added", () => {
    const html = renderToStaticMarkup(<GateBanners settings={off} />);
    expect(html).toContain("unavailable until the platform owner turns it on");
    expect(html).not.toContain("You can still add sites");
  });
  it("unknown settings never read as on", () => {
    const html = renderToStaticMarkup(<GateBanners settings={undefined} />);
    expect(html).toContain('data-gate="unknown"');
  });
});

describe("Kill switch form", () => {
  const props = { globalKillActive: false, reason: "", pending: false, onTyped: noop, onReason: noop, onSubmit: noop, onCancel: noop };
  // The class list has "disabled:" Tailwind variants, so match the attribute itself, not the word.
  const DISABLED_ATTR = /\sdisabled(=|\s|>)/;
  const submitTag = (html: string) => /<button[^>]*data-testid="kill-submit"[^>]*>/.exec(html)![0];

  it("submit is disabled until the word is typed", () => {
    expect(submitTag(renderToStaticMarkup(<KillSwitchForm {...props} orgKillActive={false} typed="" />))).toMatch(DISABLED_ATTR);
    expect(submitTag(renderToStaticMarkup(<KillSwitchForm {...props} orgKillActive={false} typed="STOP" />))).not.toMatch(DISABLED_ATTR);
  });

  it("resume is disabled while the platform-wide stop is on", () => {
    const html = renderToStaticMarkup(<KillSwitchForm {...props} orgKillActive globalKillActive typed="RESUME" />);
    expect(submitTag(html)).toContain("disabled");
  });

  it("resume says only an owner can do it", () => {
    const html = renderToStaticMarkup(<KillSwitchForm {...props} orgKillActive typed="" />);
    expect(html).toContain("Only an owner can do this");
  });
});
