import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COMPLIANCE_CATALOGUE, ORG_EVIDENCE_LIMITS } from "@audit/shared";
import type { OrgControlState, OrgEvidenceDto } from "@audit/shared";

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) => <a href={href}>{children as never}</a>,
}));

import CompliancePage from "../../app/settings/compliance/page";
import { ControlList } from "./ComplianceView";
import { ComplianceLive, EvidenceForm, EvidenceRecords, FALLBACK_NOTICE, LOADING_NOTICE, ReportDownload } from "./ComplianceLive";
import { evidenceDraftError, toEvidenceRequest, viewsFromServer } from "../../lib/compliance/logic";
import type { EvidenceDraft } from "../../lib/compliance/logic";
import { getControls, postEvidence } from "../../lib/compliance/api";

const state = (id: string, readiness: OrgControlState["readiness"]): OrgControlState => ({
  control: COMPLIANCE_CATALOGUE.find((c) => c.id === id)!, readiness,
  basis: readiness === "not_assessed" ? null : "customer_attested", latestEvidenceId: readiness === "not_assessed" ? null : "ev-1", staleAfter: null, nextStep: "x",
});
const draft = (o: Partial<EvidenceDraft> = {}): EvidenceDraft => ({
  controlId: "AC-02", kind: "access_review", title: "Q4 review", note: "", link: "https://docs.example.com/q4", collectedAt: "2026-12-01", ...o,
});

describe("server states in the list", () => {
  it("shows met only for met and labels it customer-attested", () => {
    const html = renderToStaticMarkup(<ControlList views={viewsFromServer([state("AC-01", "met"), state("AC-02", "not_met"), state("AC-03", "not_assessed")])} notice="n" />);
    expect(html).toContain("Met: 1. Not met: 1. Not assessed: 1.");
    expect(html).toContain("Customer-attested");
    expect(html).not.toMatch(/compliant|certified/i);
  });
  it("coerces an unknown server value to not assessed", () => {
    const v = viewsFromServer([{ ...state("AC-01", "met"), readiness: "compliant" as never }]);
    expect(v[0]?.readiness).toBe("not_assessed");
  });
});

describe("evidence form validation (same caps as the API)", () => {
  it("accepts a valid draft and builds an ISO request", () => {
    expect(evidenceDraftError(draft())).toBeNull();
    expect(toEvidenceRequest(draft()).collectedAt).toBe("2026-12-01T00:00:00.000Z");
  });
  it("refuses missing control, date, non-https link, credentials in link and over-long text", () => {
    expect(evidenceDraftError(draft({ controlId: "" }))).not.toBeNull();
    expect(evidenceDraftError(draft({ collectedAt: "" }))).not.toBeNull();
    expect(evidenceDraftError(draft({ link: "http://x.example.com/a" }))).not.toBeNull();
    expect(evidenceDraftError(draft({ link: "https://u:p@x.example.com/a" }))).not.toBeNull();
    expect(evidenceDraftError(draft({ link: "" }))).not.toBeNull();
    expect(evidenceDraftError(draft({ title: "x".repeat(ORG_EVIDENCE_LIMITS.titleMax + 1) }))).not.toBeNull();
    expect(evidenceDraftError(draft({ note: "x".repeat(ORG_EVIDENCE_LIMITS.noteMax + 1) }))).not.toBeNull();
  });
});

describe("fallback labelling", () => {
  it("the page initially shows the static catalogue labelled as loading, all not assessed, none met", () => {
    const html = renderToStaticMarkup(<CompliancePage />);
    expect(html).toContain(LOADING_NOTICE.replace("'", "&#x27;"));
    expect(html).toContain("Met: 0.");
    expect(html).toContain("NOT SOC 2 attested");
    expect(html).not.toContain("Record evidence");
    expect(html).not.toMatch(/compliant|certified/i);
  });
  it("the fallback text says it is not the real state", () => {
    expect(FALLBACK_NOTICE).toContain("not your real state");
    expect(renderToStaticMarkup(<ComplianceLive />)).not.toContain("Download report");
  });
});

describe("owner sections", () => {
  it("evidence form and report block carry the customer-attested and not-attested wording", () => {
    const f = renderToStaticMarkup(<EvidenceForm onAdded={() => {}} />);
    expect(f).toContain("customer-attested");
    expect(f).toContain(`maxLength="${ORG_EVIDENCE_LIMITS.noteMax}"`);
    const r = renderToStaticMarkup(<ReportDownload />);
    expect(r).toContain("NOT SOC 2 attested");
    expect(r).toContain("Download report (CSV)");
  });
  it("evidence records are rendered as text with an honest empty state", () => {
    expect(renderToStaticMarkup(<EvidenceRecords evidence={[]} />)).toContain("so no control can be met");
    const ev: OrgEvidenceDto = { id: "1", controlId: "AC-02", kind: "access_review", title: "<b>x</b>", note: null, link: "https://a.example.com", collectedAt: "2026-12-01T00:00:00Z", validUntil: null, supersedesId: null, attestation: "customer_attested", createdAt: "" };
    const html = renderToStaticMarkup(<EvidenceRecords evidence={[ev]} />);
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain("Customer-attested");
    expect(html).not.toContain("style=");
  });
});

describe("api helpers", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("call the customer routes with the session cookie and never send a staff token", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ version: "v", controls: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await getControls();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/compliance\/controls$/);
    expect(url).not.toContain("/staff/");
    expect(init.credentials).toBe("include");
    expect(JSON.stringify(init.headers ?? {})).not.toMatch(/staff/i);
  });
  it("surfaces a 403 as an ApiError status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "forbidden", message: "no" } }), { status: 403 })));
    await expect(postEvidence({} as never)).rejects.toBeTruthy();
  });
});
