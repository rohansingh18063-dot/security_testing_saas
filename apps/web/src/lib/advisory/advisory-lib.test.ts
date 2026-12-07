// Written, not yet run.
import { describe, expect, it } from "vitest";
import { pickPdfForAudit, resolveDownloadUrl } from "./advisory-api";
import {
  canWithdraw,
  isRealIsoDate,
  itemLabel,
  looksLikeSecret,
  slotLabel,
  slotSummary,
  toCreateRequest,
  validateEvidence,
  type EvidenceFormValues,
} from "./evidence-rules";
import { cardLine } from "./hub";
import { deriveVerdict, humaniseCode, normaliseOutcome, resolveVerdict, verdictCopy } from "./readiness";
import type { AdvisoryOverviewDto, PdfReportDto, ReadinessItem, ReadinessResult } from "./types";

const item = (outcome: string, checkId = outcome, tier: "mandatory" | "recommended" = "mandatory"): ReadinessItem =>
  ({ moduleId: "05", checkId, name: checkId, outcome, tier, reasonCode: "x" }) as ReadinessItem;
const result = (over: Partial<ReadinessResult>): ReadinessResult => ({
  verdict: "ready_based_on_assessed_scope",
  label: "",
  statement: "",
  policyVersion: "builtin-1",
  mandatoryBlockers: [],
  recommendedGaps: [],
  unassessedScope: [],
  assessedCheckCount: 3,
  ...over,
});

describe("verdict", () => {
  it("is not ready with any blocker, whatever the server says", () => {
    expect(resolveVerdict(result({ mandatoryBlockers: [item("failed")] }))).toBe("not_ready");
  });
  it("is not ready when nothing was assessed as passed", () => {
    expect(deriveVerdict(result({ assessedCheckCount: 0 }))).toBe("not_ready");
    expect(resolveVerdict(result({ assessedCheckCount: 0 }))).toBe("not_ready");
  });
  it("downgrades the top wording when something was not assessed or a recommended check is open", () => {
    expect(resolveVerdict(result({ unassessedScope: [item("not_assessed", "a", "recommended")] }))).toBe("conditionally_ready");
    expect(resolveVerdict(result({ recommendedGaps: [item("failed", "a", "recommended")] }))).toBe("conditionally_ready");
  });
  it("ignores an unknown or optimistic server verdict", () => {
    expect(resolveVerdict(result({ verdict: "ready" as never }))).toBe("cannot_be_assessed");
    expect(resolveVerdict(result({ verdict: "passed" as never }))).toBe("cannot_be_assessed");
  });
  it("keeps a more pessimistic server verdict", () => {
    expect(resolveVerdict(result({ verdict: "not_ready" }))).toBe("not_ready");
    expect(resolveVerdict(result({ verdict: "conditionally_ready" }))).toBe("conditionally_ready");
  });
  it("only says no blockers when the lists are empty, something passed and the server agrees", () => {
    expect(resolveVerdict(result({}))).toBe("ready_based_on_assessed_scope");
  });
  it("never has a bare positive 'Ready' headline", () => {
    for (const v of ["not_ready", "cannot_be_assessed", "conditionally_ready", "ready_based_on_assessed_scope"] as const) {
      expect(verdictCopy(v).headline).not.toMatch(/^(ready|secure|safe|passed|production ready)/i);
    }
    expect(verdictCopy("ready_based_on_assessed_scope").headline).toContain("assessed scope");
  });
  it("treats unknown outcomes as not assessed, never passed", () => {
    expect(normaliseOutcome("ok")).toBe("not_assessed");
    expect(normaliseOutcome(undefined)).toBe("not_assessed");
  });
  it("humanises reason codes", () => {
    expect(humaniseCode("check_not_in_results")).toBe("check not in results");
    expect(humaniseCode(null)).toBe("");
  });
});

describe("evidence labels", () => {
  it("never produces a passed label", () => {
    for (const s of ["evidence_current", "evidence_expired", "no_evidence", "weird", undefined]) {
      expect(slotLabel(s).toLowerCase()).not.toContain("passed");
    }
    for (const s of ["valid", "expired", "revoked", "weird"]) expect(itemLabel(s).toLowerCase()).not.toContain("passed");
  });
  it("unknown status falls back to the least favourable label", () => {
    expect(slotLabel("weird")).toBe("No evidence recorded");
    expect(slotLabel("evidence_current")).toContain("not verified by us");
  });
  it("counts current slots only", () => {
    expect(slotSummary([{ slotStatus: "evidence_current" }, { slotStatus: "evidence_expired" }, { slotStatus: "no_evidence" }])).toEqual({ total: 3, current: 1 });
  });
  it("only unrevoked items can be withdrawn", () => {
    expect(canWithdraw({ revokedAt: null })).toBe(true);
    expect(canWithdraw({ revokedAt: "2026-01-01T00:00:00Z" })).toBe(false);
  });
});

const link: EvidenceFormValues = {
  kind: "link",
  title: "Backup runbook",
  note: "",
  linkUrl: "https://wiki.example.com/backups",
  attestationText: "",
  ownerLabel: "Platform team",
  evidenceDate: "2026-03-01",
  expiresAt: "2026-09-01",
};

describe("validateEvidence", () => {
  it("accepts a good link and a good attestation", () => {
    expect(validateEvidence(link).ok).toBe(true);
    expect(validateEvidence({ ...link, kind: "attestation", linkUrl: "", attestationText: "We tested a restore on 1 March." }).ok).toBe(true);
  });
  it("requires https, no whitespace and no token in the link", () => {
    expect(validateEvidence({ ...link, linkUrl: "http://x.example.com" }).errors.linkUrl).toBeTruthy();
    expect(validateEvidence({ ...link, linkUrl: "https://x.example.com/a b" }).errors.linkUrl).toBeTruthy();
    expect(validateEvidence({ ...link, linkUrl: "https://x.example.com/a?token=abc" }).errors.linkUrl).toBeTruthy();
  });
  it("requires owner, real dates and a review date not before the evidence date", () => {
    expect(validateEvidence({ ...link, ownerLabel: " " }).errors.ownerLabel).toBeTruthy();
    expect(validateEvidence({ ...link, evidenceDate: "2026-02-31" }).errors.evidenceDate).toBeTruthy();
    expect(validateEvidence({ ...link, expiresAt: "" }).errors.expiresAt).toBeTruthy();
    expect(validateEvidence({ ...link, expiresAt: "2026-02-01" }).errors.expiresAt).toBeTruthy();
    expect(isRealIsoDate("2026-02-28")).toBe(true);
  });
  it("applies the API limits", () => {
    expect(validateEvidence({ ...link, title: "x".repeat(201) }).errors.title).toBeTruthy();
    expect(validateEvidence({ ...link, ownerLabel: "x".repeat(121) }).errors.ownerLabel).toBeTruthy();
    expect(validateEvidence({ ...link, note: "x".repeat(2001) }).errors.note).toBeTruthy();
  });
  it("rejects obvious secrets in any text field", () => {
    expect(looksLikeSecret("AKIAABCDEFGHIJKLMNOP")).toBe(true);
    expect(looksLikeSecret("postgres://user:pw12345@db.example.com/x")).toBe(true);
    expect(looksLikeSecret("Backups run nightly to a second region")).toBe(false);
    expect(validateEvidence({ ...link, note: "token: abcdefghijkl" }).ok).toBe(false);
  });
});

describe("toCreateRequest", () => {
  it("matches the strict API schema: link has linkUrl only, attestation has attestationText only, no empty optionals", () => {
    const l = toCreateRequest("p", "backup_config", { ...link, title: "  T  " });
    expect(l).toEqual({
      projectId: "p",
      itemKey: "backup_config",
      kind: "link",
      title: "T",
      ownerLabel: "Platform team",
      evidenceDate: "2026-03-01",
      expiresAt: "2026-09-01",
      linkUrl: "https://wiki.example.com/backups",
    });
    const a = toCreateRequest("p", "privacy_policy", { ...link, kind: "attestation", linkUrl: "https://ignored.example.com", attestationText: "S", note: "N" });
    expect(a).not.toHaveProperty("linkUrl");
    expect(a).toMatchObject({ kind: "attestation", attestationText: "S", note: "N" });
  });
});

describe("hub line", () => {
  const base = { hypotheses: [], checklist: [] } as unknown as AdvisoryOverviewDto;
  it("is empty (not assessed) with no hypotheses or evidence", () => {
    expect(cardLine("14", base).assessed).toBe(false);
    expect(cardLine("17", base).assessed).toBe(false);
  });
  it("counts reviewed hypotheses and current slots, with no pass wording", () => {
    const o = {
      hypotheses: [{ reviewStatus: "dismissed" }, { reviewStatus: "unreviewed" }],
      checklist: [
        { moduleId: "17", slotStatus: "evidence_current" },
        { moduleId: "17", slotStatus: "no_evidence" },
        { moduleId: "18", slotStatus: "evidence_expired" },
      ],
    } as unknown as AdvisoryOverviewDto;
    expect(cardLine("14", o).text).toBe("2 hypotheses raised, 1 reviewed by a person");
    expect(cardLine("17", o).text).toContain("1 of 2");
    expect(cardLine("18", o).assessed).toBe(false);
    expect(cardLine("17", o).text.toLowerCase()).not.toContain("passed");
  });
});

describe("PDF helpers", () => {
  const pdf = (over: Partial<PdfReportDto>): PdfReportDto =>
    ({ id: "11111111-1111-1111-1111-111111111111", auditId: "a1", createdAt: "2026-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z", ...over }) as PdfReportDto;
  it("picks the newest unexpired PDF for the audit", () => {
    const got = pickPdfForAudit(
      [pdf({ id: "old", createdAt: "2026-01-01T00:00:00Z" }), pdf({ id: "new", createdAt: "2026-02-01T00:00:00Z" }), pdf({ id: "other", auditId: "a2" }), pdf({ id: "exp", createdAt: "2026-03-01T00:00:00Z", expiresAt: "2026-03-02T00:00:00Z" })],
      "a1",
      Date.parse("2026-06-01T00:00:00Z"),
    );
    expect(got?.id).toBe("new");
    expect(pickPdfForAudit([], "a1")).toBeUndefined();
  });
  it("only accepts the API's download path shape and joins it to the API origin", () => {
    const ok = "/v1/reports/pdf/11111111-1111-1111-1111-111111111111/download?token=abc.def";
    expect(resolveDownloadUrl(ok, "http://localhost:4000/v1")).toBe(`http://localhost:4000${ok}`);
    expect(() => resolveDownloadUrl("https://evil.example.com/x", "http://localhost:4000/v1")).toThrow();
    expect(() => resolveDownloadUrl("/v1/reports/pdf/x/download?token=a", "http://localhost:4000/v1")).toThrow();
  });
});
