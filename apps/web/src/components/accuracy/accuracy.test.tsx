import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ACCURACY_LIMITATIONS, MODULE_REGISTRY } from "@audit/shared";
import type { AccuracyMeasurement, AccuracyModuleSummary, AccuracySummaryDto } from "@audit/shared";

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) => <a href={href}>{children as never}</a>,
}));

vi.mock("@/components/accuracy/AccuracyLive", () => ({ AccuracyLive: () => <p>live data placeholder</p> }));

import AccuracyPage from "../../app/accuracy/page";
import { matchModule, MODULE_SUBLINKS } from "../ModuleTheme";
import { AccuracyTable, ModuleRow, SyntheticNotice } from "./AccuracyTable";
import { basisText, formatMetric, formatRunDate, measuredOnText } from "../../lib/accuracy/format";

const total: AccuracyMeasurement = {
  split: "all", language: "all", tp: 44, fp: 17, fn: 58, nPositive: 102,
  precision: { value: 0.7213, lo: 0.6, hi: 0.82 }, recall: { value: 0.4314, lo: 0.34, hi: 0.53 },
};
const measured: AccuracyModuleSummary = {
  moduleId: "01", name: "Application Security", status: "measured", runAt: "2026-12-08T08:48:17.530Z", gitSha: "unknown",
  toolVersions: ["semgrep 1.95.0"], corpusVersion: null, total,
  splits: [{ ...total, split: "holdout", nPositive: 26, tp: 10, fp: 0, fn: 16, precision: { value: 1, lo: 0.72, hi: 1 }, recall: { value: 0.38, lo: 0.22, hi: 0.57 } }],
};
const unmeasured = (id: string, name: string): AccuracyModuleSummary => ({
  moduleId: id, name, status: "not_measured", runAt: null, gitSha: null, toolVersions: [], corpusVersion: null, total: null, splits: [],
});
const dto = (): AccuracySummaryDto => ({
  generatedAt: "2026-12-08T10:00:00.000Z",
  modules: MODULE_REGISTRY.map((m) => (m.id === "01" ? measured : unmeasured(m.id, m.name))),
  limitations: [...ACCURACY_LIMITATIONS],
});

describe("formatting", () => {
  it("shows two decimals with the interval and never a default for a missing metric", () => {
    expect(formatMetric(total.precision)).toBe("0.72 [0.60-0.82]");
    expect(formatMetric(null)).toBe("not computed");
    expect(formatRunDate(null)).toBe("date not recorded");
    expect(formatRunDate("garbage")).toBe("date not recorded");
  });
  it("says Measured on N cases and explains the different bases", () => {
    expect(measuredOnText(total)).toBe("Measured on 102 cases (precision 0.72 [0.60-0.82], recall 0.43 [0.34-0.53])");
    expect(basisText(total)).toContain("61 reported findings");
    expect(basisText(total)).toContain("102 planted issues");
  });
});

describe("rows", () => {
  it("a measured module shows N, intervals, tool versions, date and splits", () => {
    const html = renderToStaticMarkup(<ul><ModuleRow m={measured} /></ul>);
    expect(html).toContain("01 Application Security");
    expect(html).toContain("Measured on 102 cases (precision 0.72 [0.60-0.82]");
    expect(html).toContain("semgrep 1.95.0");
    expect(html).toContain("2026-12-08");
    expect(html).toContain("Held-out cases: Measured on 26 cases");
    expect(html).toContain("corpus version not recorded");
  });
  it("an unmeasured module says Not measured and shows no number", () => {
    const html = renderToStaticMarkup(<ul><ModuleRow m={unmeasured("13", "Infrastructure")} /></ul>);
    expect(html).toContain("Not measured");
    expect(html).not.toMatch(/Measured on|precision|\d\.\d\d/);
  });
});

describe("table and page", () => {
  it("lists every module once, counts the measured ones and has no combined figure", () => {
    const html = renderToStaticMarkup(<AccuracyTable data={dto()} />);
    expect(html).toContain(`Measured: 1 of ${MODULE_REGISTRY.length} modules`);
    expect(html).toContain("there is no combined figure");
    expect((html.match(/Not measured/g) ?? []).length).toBe(MODULE_REGISTRY.length - 1);
  });
  it("the synthetic note and the limitations are shown, and the banned words are absent", () => {
    const note = renderToStaticMarkup(<SyntheticNotice />);
    expect(note).toContain("synthetic");
    expect(note).toContain("not a guarantee");
    const page = renderToStaticMarkup(<AccuracyPage />) + renderToStaticMarkup(<AccuracyTable data={dto()} />);
    expect(page).toContain("What is this page?");
    expect(page.indexOf("What is this page?")).toBeLessThan(page.indexOf("synthetic"));
    expect(page).not.toMatch(/\b(secure|compliant|certified)\b/i);
    expect(page).not.toContain("style=");
  });
  it("is reachable from the Security Center menu and belongs to that module", () => {
    expect(MODULE_SUBLINKS.security?.some((l) => l.href === "/accuracy")).toBe(true);
    expect(matchModule("/accuracy")?.key).toBe("security");
  });
});
