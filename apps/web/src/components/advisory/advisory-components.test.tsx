// Written, not yet run. Static rendering (no DOM library), same approach as OutcomeBadge.test.tsx.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Disclaimer, LegalReviewBanner } from "./AdvisoryBanner";
import { EvidenceRows, SlotChip } from "./EvidenceChecklist";
import { HypothesisList } from "./HypothesisList";
import { MandatoryChecks } from "./MandatoryChecks";
import { PrivacySignals } from "./PrivacySignals";
import { VerdictCard } from "./VerdictCard";
import type { EvidenceItemDto, HypothesisDto, ReadinessDto, ReadinessItem, ReadinessResult } from "@/lib/advisory/types";

const it1 = (outcome: string, id: string, tier: "mandatory" | "recommended" = "mandatory"): ReadinessItem =>
  ({ moduleId: "05", checkId: id, name: `Check ${id}`, outcome, tier, reasonCode: "check_failed" }) as ReadinessItem;
const res = (over: Partial<ReadinessResult>): ReadinessResult => ({
  verdict: "ready_based_on_assessed_scope",
  label: "No blockers found in the assessed scope",
  statement: "This covers only what was assessed.",
  policyVersion: "builtin-1+org-2",
  mandatoryBlockers: [],
  recommendedGaps: [],
  unassessedScope: [],
  assessedCheckCount: 4,
  ...over,
});
const readiness = (over: Partial<ReadinessResult>): ReadinessDto => ({ auditId: "a", projectId: "p", computedAt: "2026-01-01T00:00:00Z", result: res(over) });

describe("VerdictCard", () => {
  it("shows Not ready with a blocker even if the server claims otherwise", () => {
    const html = renderToStaticMarkup(<VerdictCard readiness={readiness({ mandatoryBlockers: [it1("failed", "1")] })} />);
    expect(html).toContain("Not ready");
    expect(html).toContain('data-verdict="not_ready"');
    expect(html).not.toContain("No blockers found");
  });
  it("shows Not ready when nothing was assessed", () => {
    const html = renderToStaticMarkup(<VerdictCard readiness={readiness({ assessedCheckCount: 0 })} />);
    expect(html).toContain('data-verdict="not_ready"');
  });
  it("shows Cannot be assessed for an unrecognised server verdict", () => {
    const html = renderToStaticMarkup(<VerdictCard readiness={readiness({ verdict: "ready" as never })} />);
    expect(html).toContain("Cannot be assessed");
  });
  it("shows the scoped wording, the policy version and a caveat when clear", () => {
    const html = renderToStaticMarkup(<VerdictCard readiness={readiness({})} />);
    expect(html).toContain("No blockers found in the assessed scope");
    expect(html).toContain("builtin-1+org-2");
    expect(html).toContain("not a guarantee");
    expect(html).not.toContain("emerald");
  });
  it("never uses a bare Ready or production-ready headline", () => {
    for (const over of [{}, { recommendedGaps: [it1("failed", "g", "recommended")] }, { mandatoryBlockers: [it1("error", "e")] }]) {
      const html = renderToStaticMarkup(<VerdictCard readiness={readiness(over)} />);
      expect(html).not.toMatch(/>\s*(Ready|Production ready|Secure|Passed)\s*</i);
    }
  });
});

describe("MandatoryChecks", () => {
  it("lists blockers, recommended gaps and unassessed scope with distinct badges", () => {
    const html = renderToStaticMarkup(
      <MandatoryChecks result={res({ mandatoryBlockers: [it1("failed", "1")], recommendedGaps: [it1("failed", "2", "recommended")], unassessedScope: [it1("not_assessed", "3")] })} />,
    );
    expect(html).toContain("Blockers (1)");
    expect(html).toContain("Recommended checks that are open (1)");
    expect(html).toContain("Not assessed or errored (1)");
    expect(html).toContain('data-outcome="failed"');
    expect(html).toContain('data-outcome="not_assessed"');
  });
  it("shows no pass badge anywhere and says passed checks are not itemised when empty", () => {
    const html = renderToStaticMarkup(<MandatoryChecks result={res({})} />);
    expect(html).toContain("not itemised");
    expect(html).not.toContain('data-outcome="passed"');
  });
  it("renders reason text as text", () => {
    const html = renderToStaticMarkup(<MandatoryChecks result={res({ mandatoryBlockers: [{ ...it1("failed", "1"), name: "<b>x</b>" }] })} />);
    expect(html).not.toContain("<b>x</b>");
  });
});

const ev = (over: Partial<EvidenceItemDto>): EvidenceItemDto => ({
  id: "i1",
  projectId: "p",
  moduleId: "17",
  itemKey: "backup_config",
  kind: "link",
  title: "Backup runbook",
  note: null,
  linkUrl: "https://wiki.example.com/backups",
  attestationText: null,
  ownerLabel: "Platform team",
  evidenceDate: "2026-03-01",
  expiresAt: "2026-09-01",
  createdAt: "2026-03-01T00:00:00Z",
  revokedAt: null,
  status: "valid",
  unverified: true,
  ...over,
});

describe("EvidenceRows and SlotChip", () => {
  it("valid evidence says recorded and not verified, never passed, no green", () => {
    const html = renderToStaticMarkup(<EvidenceRows items={[ev({})]} />);
    expect(html).toContain("not verified by us");
    expect(html.toLowerCase()).not.toContain("passed");
    expect(html).not.toContain("emerald");
  });
  it("expired and withdrawn evidence are labelled as not counted", () => {
    const html = renderToStaticMarkup(<EvidenceRows items={[ev({ status: "expired" }), ev({ id: "i2", status: "revoked", revokedAt: "2026-04-01T00:00:00Z" })]} />);
    expect(html).toContain("Expired, not counted");
    expect(html).toContain("Withdrawn, not counted");
  });
  it("withdraw is offered only for unrevoked items", () => {
    const html = renderToStaticMarkup(<EvidenceRows items={[ev({}), ev({ id: "i2", revokedAt: "2026-04-01T00:00:00Z", status: "revoked" })]} onWithdraw={() => undefined} />);
    expect(html.match(/Withdraw</g)?.length).toBe(1);
  });
  it("renders evidence text and links as text, not markup or anchors", () => {
    const html = renderToStaticMarkup(<EvidenceRows items={[ev({ note: "<img src=x onerror=alert(1)>", linkUrl: "https://a.example.com/x" })]} />);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<a ");
  });
  it("slot chip: no evidence is dashed and an unknown status falls back to no evidence", () => {
    const none = renderToStaticMarkup(<SlotChip status="no_evidence" />);
    expect(none).toContain("No evidence recorded");
    expect(none).toContain("border-dashed");
    expect(renderToStaticMarkup(<SlotChip status="surprise" />)).toContain('data-advisory-state="no_evidence"');
  });
});

describe("HypothesisList", () => {
  const h = (over: Partial<HypothesisDto>): HypothesisDto => ({
    id: "h1",
    auditId: "a",
    title: "Price can change after checkout",
    description: "Order total is recomputed from client input.",
    category: "client_side_price",
    evidence: [{ file: "src/order.ts", startLine: 10, endLine: 14, snippetHash: "abcdef0123456789abcdef" }],
    classification: "hypothesis",
    confidence: "low",
    origin: "deterministic",
    label: null,
    needsHumanReview: true,
    reviewStatus: "unreviewed",
    reviewedAt: null,
    reviewNote: null,
    createdAt: "2026-01-01T00:00:00Z",
    ...over,
  });
  it("hides a hypothesis that has no evidence", () => {
    const html = renderToStaticMarkup(<HypothesisList items={[h({ evidence: [] })]} />);
    expect(html).not.toContain("Price can change");
    expect(html).toContain("hidden");
  });
  it("labels it a hypothesis, and AI-generated when the origin says so", () => {
    const html = renderToStaticMarkup(<HypothesisList items={[h({ origin: "ai_generated", label: "AI-generated" })]} />);
    expect(html).toContain("Hypothesis, not a finding");
    expect(html).toContain("AI-generated");
    expect(html).toContain("src/order.ts");
  });
  it("does not show the AI label for rule-based items", () => {
    expect(renderToStaticMarkup(<HypothesisList items={[h({})]} />)).not.toContain("AI-generated");
  });
  it("offers review only for unreviewed items and only when a handler is given", () => {
    expect(renderToStaticMarkup(<HypothesisList items={[h({})]} />)).not.toContain("Dismiss");
    expect(renderToStaticMarkup(<HypothesisList items={[h({})]} onReview={() => undefined} />)).toContain("Dismiss");
    expect(renderToStaticMarkup(<HypothesisList items={[h({ reviewStatus: "dismissed" })]} onReview={() => undefined} />)).not.toContain(">Dismiss<");
  });
  it("shows a dismissed hypothesis as reviewed by a person, never as passed", () => {
    const html = renderToStaticMarkup(<HypothesisList items={[h({ reviewStatus: "dismissed", reviewNote: "Checked, server-side" })]} />);
    expect(html).toContain("Dismissed by a reviewer");
    expect(html).toContain("Checked, server-side");
    expect(html.toLowerCase()).not.toContain("passed");
  });
});

describe("PrivacySignals, Disclaimer and LegalReviewBanner", () => {
  it("legal banner says it is not legal advice", () => {
    expect(renderToStaticMarkup(<LegalReviewBanner />)).toContain("not legal advice");
    expect(renderToStaticMarkup(<LegalReviewBanner />)).toContain("Needs legal review");
  });
  it("empty inventory is not evidence of no data handling", () => {
    expect(renderToStaticMarkup(<PrivacySignals signals={[]} />)).toContain("not evidence that no personal data");
  });
  it("shows file and lines but never a snippet", () => {
    const html = renderToStaticMarkup(
      <PrivacySignals
        disclaimer="starting point only"
        signals={[{ category: "email_collection", kind: "form_field", detail: null, evidence: { file: "src/a.ts", startLine: 3, endLine: 4, snippetHash: "a".repeat(64) } }]}
      />,
    );
    expect(html).toContain("src/a.ts");
    expect(html).toContain("starting point only");
    expect(html).not.toContain("a".repeat(64));
  });
  it("Disclaimer renders nothing without text", () => {
    expect(renderToStaticMarkup(<Disclaimer text={undefined} />)).toBe("");
  });
});
