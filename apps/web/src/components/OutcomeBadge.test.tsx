// Written, not yet run. Uses react-dom/server so no DOM test library is needed.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OUTCOMES, OutcomeBadge, type Outcome } from "./OutcomeBadge";

const ALL: Outcome[] = ["passed", "failed", "not_assessed", "not_applicable", "error"];

describe("OutcomeBadge", () => {
  it("defines exactly the five outcome states", () => {
    expect(Object.keys(OUTCOMES).sort()).toEqual([...ALL].sort());
  });

  it.each(ALL)("renders text label and icon for %s (never colour alone)", (outcome) => {
    const html = renderToStaticMarkup(<OutcomeBadge outcome={outcome} />);
    expect(html).toContain(OUTCOMES[outcome].label);
    expect(html).toContain("<svg");
    expect(html).toContain(`data-outcome="${outcome}"`);
  });

  it("keeps Not assessed visually distinct from Passed", () => {
    const a = renderToStaticMarkup(<OutcomeBadge outcome="not_assessed" />);
    const p = renderToStaticMarkup(<OutcomeBadge outcome="passed" />);
    expect(a).not.toEqual(p);
    expect(a).toContain("border-dashed");
    expect(p).not.toContain("border-dashed");
  });

  it("exposes the reason code as a tooltip", () => {
    const html = renderToStaticMarkup(<OutcomeBadge outcome="not_assessed" reason="no_live_target" />);
    expect(html).toContain('title="no_live_target"');
  });
});
