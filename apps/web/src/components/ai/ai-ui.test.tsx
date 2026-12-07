// Written, not yet run. react-dom/server only (no DOM library), like MaskedValue.test.tsx.
import { MASK_FIXED } from "@audit/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AiAnnotation } from "@/lib/ai/types";
import { AI_LABEL_TEXT } from "@/lib/ai/text";
import { AiAnnotationView } from "./AiAnnotationView";
import { AiDisabledNotice } from "./AiDisabledNotice";
import { AiLabel } from "./AiLabel";
import { AuditNarrativeView } from "./AuditNarrativeCard";
import { PolicyTierPicker } from "./PolicyTierPicker";
import { UsageSummary } from "./UsageSummary";

const base: AiAnnotation = {
  id: "a1",
  findingId: "f1",
  auditId: "au1",
  sections: [],
  suggestion: null,
  triageSuggestion: null,
  relatedFindingIds: [],
  groupKey: null,
  myFeedback: null,
  kind: "explanation",
  // The API-supplied label must be ignored in favour of the fixed one.
  label: "AI-generated",
  summary: "This route builds a query from user input.",
  evidence: [{ file: "src/routes/user.ts", startLine: 10, endLine: 14, snippetHash: "abcdef0123456789" }],
  confidence: "medium",
  model: "model-x",
  promptVersion: "explain-v1",
  createdAt: "2026-01-01T00:00:00Z",
};

const kinds: AiAnnotation["kind"][] = ["triage", "explanation", "correlation", "narrative"];

describe("AiLabel", () => {
  it("always carries the fixed wording", () => {
    expect(renderToStaticMarkup(<AiLabel />)).toContain(AI_LABEL_TEXT);
    expect(AI_LABEL_TEXT).toBe("AI-generated suggestion, not a verdict");
  });
});

describe("AiAnnotationView", () => {
  it.each(kinds)("renders the AI label for kind %s (shown)", (kind) => {
    const html = renderToStaticMarkup(<AiAnnotationView annotation={{ ...base, kind }} findingId="f1" />);
    expect(html).toContain(AI_LABEL_TEXT);
  });

  it.each(kinds)("renders the AI label for kind %s even when hidden for missing evidence", (kind) => {
    const html = renderToStaticMarkup(<AiAnnotationView annotation={{ ...base, kind, evidence: [] }} findingId="f1" />);
    expect(html).toContain(AI_LABEL_TEXT);
  });

  it("never renders AI text without the label: every article contains it", () => {
    for (const evidence of [base.evidence, []]) {
      const html = renderToStaticMarkup(<AiAnnotationView annotation={{ ...base, evidence }} findingId="f1" />);
      expect(html.split("<article").length - 1).toBe(1);
      expect(html).toContain('data-ai-label="true"');
    }
  });

  it("links every evidence item to the code location", () => {
    const html = renderToStaticMarkup(<AiAnnotationView annotation={base} findingId="f1" />);
    expect(html).toContain('data-evidence-link="true"');
    expect(html).toContain("/findings/f1?file=src%2Froutes%2Fuser.ts&amp;startLine=10&amp;endLine=14#evidence");
    expect(html).toContain("src/routes/user.ts:10-14");
  });

  it("hides the summary of an annotation that has no evidence", () => {
    const html = renderToStaticMarkup(<AiAnnotationView annotation={{ ...base, evidence: [] }} findingId="f1" />);
    expect(html).not.toContain(base.summary);
    expect(html).toContain("not shown");
  });

  it("renders unsafe evidence paths as text without a link", () => {
    const html = renderToStaticMarkup(
      <AiAnnotationView annotation={{ ...base, evidence: [{ file: "../../etc/passwd", startLine: 1, endLine: 1, snippetHash: "abcdef0123" }] }} findingId="f1" />,
    );
    expect(html).not.toContain('data-evidence-link="true"');
    expect(html).toContain("location cannot be opened");
  });

  it("is text only: markup in the summary is escaped", () => {
    const html = renderToStaticMarkup(
      <AiAnnotationView annotation={{ ...base, summary: '<img src=x onerror=alert(1)> [link](javascript:alert(1))' }} findingId="f1" />,
    );
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("masks secret-shaped tokens that slip into AI text", () => {
    const html = renderToStaticMarkup(
      <AiAnnotationView annotation={{ ...base, summary: "Key AKIAFAKEFAKEFAKE1234 and ghp_FAKEFAKEFAKEFAKEFAKEFAKE1234567890 found." }} findingId="f1" />,
    );
    expect(html).not.toContain("AKIAFAKEFAKEFAKE1234");
    expect(html).not.toContain("ghp_FAKEFAKE");
    expect(html).toContain(MASK_FIXED);
  });

  it("shows a triage suggestion BESIDE the deterministic result and says the result is unchanged", () => {
    const html = renderToStaticMarkup(
      <AiAnnotationView
        annotation={{ ...base, kind: "triage", triageSuggestion: "likely_false_positive" }}
        findingId="f1"
        deterministic={<span>Status: open, Severity: high</span>}
      />,
    );
    expect(html).toContain("Status: open, Severity: high");
    expect(html).toContain("Decided by the built-in checks");
    expect(html).toContain("AI suggests this is likely a false positive");
    expect(html).toContain("never changes severity or status");
    // The deterministic block must come before the AI block (left of it).
    expect(html.indexOf("Status: open")).toBeLessThan(html.indexOf("AI suggests"));
  });

  it("falls back to 'needs review' for an unknown triage value", () => {
    const html = renderToStaticMarkup(
      <AiAnnotationView annotation={{ ...base, kind: "triage", triageSuggestion: "safe_to_ignore" as never }} findingId="f1" />,
    );
    expect(html).toContain("a person should review this");
  });

  it("never says secure or verified", () => {
    const html = renderToStaticMarkup(<AiAnnotationView annotation={base} findingId="f1" />).toLowerCase();
    expect(html).not.toMatch(/\bsecure\b|\bverified\b/);
  });
});

describe("AuditNarrativeView", () => {
  it("labels the empty state and the heading, and states scores are unchanged", () => {
    const html = renderToStaticMarkup(<AuditNarrativeView narrative={null} />);
    expect(html).toContain(AI_LABEL_TEXT);
    expect(html).toContain("No AI summary exists");
    expect(html).toContain("not changed by it");
  });

  it("labels a real narrative", () => {
    const html = renderToStaticMarkup(
      <AuditNarrativeView narrative={{ ...base, kind: "narrative", auditId: "au1", findingId: "f1" }} />,
    );
    expect(html.split(AI_LABEL_TEXT).length - 1).toBeGreaterThanOrEqual(2);
    expect(html).toContain(base.summary);
  });
});

describe("AiDisabledNotice", () => {
  it("says AI is off and nothing is sent", () => {
    const html = renderToStaticMarkup(<AiDisabledNotice />);
    expect(html).toContain("AI features are switched off");
    expect(html).toContain("Nothing from your project is sent");
  });
});

describe("PolicyTierPicker", () => {
  const props = { onChange: () => undefined, onAcceptedChange: () => undefined };
  it("lists all four tiers with what leaves the platform", () => {
    const html = renderToStaticMarkup(<PolicyTierPicker {...props} value={null} accepted={false} needsAcceptance={false} />);
    for (const t of ["zdr_only", "standard", "byok", "self_hosted"]) expect(html).toContain(`ai-tier-${t}`);
    expect(html.split("What leaves the platform").length - 1).toBe(4);
    expect(html).toContain("What is never sent");
  });
  it("shows the explicit acceptance only for Standard without a current acceptance", () => {
    const std = renderToStaticMarkup(<PolicyTierPicker {...props} value="standard" accepted={false} needsAcceptance />);
    expect(std).toContain("Your acceptance is needed");
    expect(std).toContain('type="checkbox"');
    const done = renderToStaticMarkup(<PolicyTierPicker {...props} value="standard" accepted={false} needsAcceptance={false} />);
    expect(done).not.toContain("Your acceptance is needed");
    const zdr = renderToStaticMarkup(<PolicyTierPicker {...props} value="zdr_only" accepted={false} needsAcceptance />);
    expect(zdr).not.toContain("Your acceptance is needed");
  });
});

describe("UsageSummary", () => {
  const usage = { periodStart: "2026-12-01T00:00:00Z", periodEnd: "2026-12-31T00:00:00Z", callCount: 0, cachedCount: 0, blockedCount: 0, inputTokens: 0, outputTokens: 0, costMicros: 0, budgetMicros: 0, byPurpose: [] };
  it("gives an honest empty state", () => {
    expect(renderToStaticMarkup(<UsageSummary usage={usage} />)).toContain("No AI calls were made");
  });
  it("shows cost and budget share", () => {
    const html = renderToStaticMarkup(<UsageSummary usage={{ ...usage, callCount: 4, costMicros: 2_500_000, budgetMicros: 10_000_000, byPurpose: [{ purpose: "explain", calls: 4, costMicros: 2_500_000 }] }} />);
    expect(html).toContain("$2.50");
    expect(html).toContain("25% of $10.00");
    expect(html).toContain("Explanations");
  });
});
