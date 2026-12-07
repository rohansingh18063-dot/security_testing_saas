import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { COMPLIANCE_CATALOGUE } from "@audit/shared";
import type { GapAssessment, GapRow } from "@audit/shared";
import CompliancePage from "../../app/settings/compliance/page";
import { ApiGaps, ControlList, EvidenceList, NotAttestedNotice, OwnerActions } from "./ComplianceView";
import { buildControlViews, ownerActionsFor, readinessOf, summarise } from "../../lib/compliance/logic";

const row = (controlId: string, status: GapRow["status"]): GapRow => ({
  controlId, title: "t", criteria: [], status, latestEvidenceId: status === "no_evidence" ? null : "ev-1",
  latestCollectedAt: null, staleAfter: null, owner: null, nextStep: "x",
});
const assessment = (rows: GapRow[]): GapAssessment => ({
  catalogueVersion: "v", generatedAt: "2026-12-07T00:00:00Z", disclaimer: "d",
  summary: { total: rows.length, evidenceCurrent: 0, evidenceStale: 0, noEvidence: 0 }, rows,
});

describe("readiness mapping", () => {
  it("never shows unassessed or missing evidence as met", () => {
    expect(readinessOf(undefined)).toBe("not_assessed");
    expect(readinessOf(null)).toBe("not_assessed");
    expect(readinessOf({ status: "no_evidence" })).toBe("not_assessed");
    expect(readinessOf({ status: "evidence_stale" })).toBe("not_met");
    expect(readinessOf({ status: "evidence_current" })).toBe("met");
  });
  it("with no assessment every control is not assessed and none is met", () => {
    const views = buildControlViews();
    expect(views).toHaveLength(COMPLIANCE_CATALOGUE.length);
    expect(views.every((v) => v.readiness === "not_assessed")).toBe(true);
    expect(summarise(views).met).toBe(0);
  });
  it("only the control with current evidence is met", () => {
    const views = buildControlViews(assessment([row("AC-01", "evidence_current"), row("AC-02", "no_evidence")]));
    expect(views.find((v) => v.control.id === "AC-01")?.readiness).toBe("met");
    expect(views.find((v) => v.control.id === "AC-02")?.readiness).toBe("not_assessed");
    expect(summarise(views).met).toBe(1);
  });
});

describe("page wording and states", () => {
  const html = renderToStaticMarkup(<CompliancePage />);
  it("starts with the What is this page box", () => {
    expect(html.toLowerCase()).toContain("what is this page");
  });
  it("says plainly it is not SOC 2 attested", () => {
    expect(html).toContain("NOT SOC 2 attested");
    expect(renderToStaticMarkup(<NotAttestedNotice />)).toContain("collect evidence only");
  });
  it("never uses compliant, certified or SOC 2 ready", () => {
    expect(html).not.toMatch(/compliant|certified|soc 2 ready|soc2 ready/i);
  });
  it("shows no Met label when nothing is assessed", () => {
    expect(html).not.toContain("Met (current evidence on file)");
    expect(html).toContain("Not assessed");
    expect(renderToStaticMarkup(<ControlList />)).toContain("Met: 0.");
  });
  it("shows Met only for current evidence", () => {
    const h = renderToStaticMarkup(<ControlList assessment={assessment([row("AC-01", "evidence_current")])} />);
    expect(h).toContain("Met: 1.");
  });
  it("has honest empty states and lists the API gaps", () => {
    expect(renderToStaticMarkup(<EvidenceList />)).toContain("No evidence records are available");
    expect(renderToStaticMarkup(<OwnerActions viewer="owner" />)).toContain("no owner action");
    expect(renderToStaticMarkup(<ApiGaps />)).toContain("staff token");
  });
  it("has no inline styles and no raw html injection", () => {
    expect(html).not.toContain("style=");
    expect(html).not.toContain("dangerouslySetInnerHTML");
  });
});

describe("role gating", () => {
  it("offers no owner action to any role because no customer endpoint exists", () => {
    expect(ownerActionsFor("owner")).toEqual([]);
    expect(ownerActionsFor("member")).toEqual([]);
    expect(ownerActionsFor(undefined)).toEqual([]);
    expect(renderToStaticMarkup(<OwnerActions viewer="member" />)).not.toContain("<button");
  });
});
