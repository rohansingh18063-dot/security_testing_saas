// Written, not yet run.
import { MASK_FIXED } from "@audit/shared";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { normaliseAnnotations } from "./ai-api";
import { isAiDisabledError, shouldRetry } from "./errors";
import { buildEvidenceHref, isSafeEvidencePath, shortHash } from "./evidence";
import { formatMicros, parseDollarsToMicros, percentUsed } from "./money";
import { buildUpdate, hasCurrentStandardAcceptance, needsStandardAcceptance, validateBudgets } from "./settings-form";
import { STANDARD_TERMS_VERSION } from "./tiers";
import { sanitizeAiText } from "./text";
import type { AiSettingsDto } from "./types";

const settings = (over: Partial<AiSettingsDto> = {}): AiSettingsDto => ({
  featureEnabled: true,
  aiEnabled: false,
  policyTier: "zdr_only",
  standardTermsAcceptedAt: null,
  standardTermsVersion: null,
  perAuditBudgetMicros: 1_000_000,
  perOrgMonthlyBudgetMicros: 20_000_000,
  ...over,
});
const budgets = { perAudit: "1.00", perOrgMonthly: "20.00" };

describe("money", () => {
  it("parses dollars to micros with integer maths", () => {
    expect(parseDollarsToMicros("12.5")).toBe(12_500_000);
    expect(parseDollarsToMicros("0.07")).toBe(70_000);
    expect(parseDollarsToMicros("3")).toBe(3_000_000);
  });
  it.each(["", "-1", "1.234", "abc", "1e3", "99999999"])("rejects %j", (v) => expect(parseDollarsToMicros(v)).toBeNull());
  it("formats and computes percent", () => {
    expect(formatMicros(1_234_000)).toBe("$1.23");
    expect(formatMicros(-1)).toBe("unknown");
    expect(percentUsed(5, 0)).toBeNull();
    expect(percentUsed(20, 10)).toBe(100);
  });
});

describe("sanitizeAiText", () => {
  it("strips control and bidi characters", () => {
    expect(sanitizeAiText("a\u0000b\u202Ec")).toBe("abc");
  });
  it("masks secret-shaped tokens and PEM headers", () => {
    const out = sanitizeAiText("AKIAFAKEFAKEFAKE1234 -----BEGIN RSA PRIVATE KEY-----");
    expect(out).not.toContain("AKIAFAKE");
    expect(out).not.toContain("PRIVATE KEY");
    expect(out).toContain(MASK_FIXED);
  });
  it("caps length and tolerates non-strings", () => {
    expect(sanitizeAiText("x".repeat(9000)).length).toBeLessThanOrEqual(4001);
    expect(sanitizeAiText(42)).toBe("");
  });
});

describe("evidence", () => {
  const ref = { file: "src/a b.ts", startLine: 3, endLine: 5, snippetHash: "abcdef0123" };
  it("builds an encoded link and swaps reversed ranges", () => {
    expect(buildEvidenceHref("f1", ref)).toBe("/findings/f1?file=src%2Fa+b.ts&startLine=3&endLine=5#evidence");
    expect(buildEvidenceHref("f1", { ...ref, startLine: 9, endLine: 5 })).toContain("endLine=9");
  });
  it.each(["../x", "a/../b", "/etc/passwd", "C:\\x", "a\\b", "a\nb", ""])("rejects unsafe path %j", (p) => {
    expect(isSafeEvidencePath(p)).toBe(false);
    expect(buildEvidenceHref("f1", { ...ref, file: p })).toBeNull();
  });
  it("needs a finding id and valid lines", () => {
    expect(buildEvidenceHref(null, ref)).toBeNull();
    expect(buildEvidenceHref("f1", { ...ref, startLine: 0 })).toBeNull();
  });
  it("only shows hex hashes", () => {
    expect(shortHash("ABCDEF0123456789")).toBe("ABCDEF01");
    expect(shortHash("secret-snippet text")).toBeNull();
  });
});

describe("normaliseAnnotations", () => {
  const ok = { id: "a", findingId: "f", kind: "triage", label: "AI-generated", summary: "s", evidence: [], confidence: "low", model: "m", promptVersion: "p", createdAt: "t" };
  it("accepts an array or an { annotations } wrapper and drops malformed items", () => {
    expect(normaliseAnnotations([ok, null, { id: 1 }, { ...ok, kind: "verdict" }])).toHaveLength(1);
    expect(normaliseAnnotations({ annotations: [ok] })).toHaveLength(1);
    expect(normaliseAnnotations("nope")).toEqual([]);
  });
  it("defaults missing evidence to an empty list", () => {
    const noEv: Record<string, unknown> = { ...ok };
    delete noEv.evidence;
    expect(normaliseAnnotations([noEv])[0]!.evidence).toEqual([]);
  });
});

describe("errors", () => {
  it("detects 503 ai_disabled only", () => {
    expect(isAiDisabledError(new ApiError(503, "ai_disabled", "off"))).toBe(true);
    expect(isAiDisabledError(new ApiError(503, "other", "x"))).toBe(false);
    expect(isAiDisabledError(new Error("x"))).toBe(false);
  });
  it("does not retry fixed answers", () => {
    expect(shouldRetry(0, new ApiError(503, "ai_disabled", "off"))).toBe(false);
    expect(shouldRetry(0, new ApiError(500, "x", "x"))).toBe(true);
    expect(shouldRetry(2, new ApiError(500, "x", "x"))).toBe(false);
  });
});

describe("settings form", () => {
  it("validates budgets", () => {
    expect(validateBudgets(budgets).ok).toBe(true);
    expect(validateBudgets({ perAudit: "30", perOrgMonthly: "20" }).ok).toBe(false);
    expect(validateBudgets({ perAudit: "0", perOrgMonthly: "20" }).ok).toBe(false);
  });
  it("requires an explicit current acceptance for standard", () => {
    const s = settings();
    expect(needsStandardAcceptance(s, "standard")).toBe(true);
    expect(needsStandardAcceptance(s, "zdr_only")).toBe(false);
    const r = buildUpdate({ current: s, tier: "standard", accepted: false, budgets });
    expect(r.ok).toBe(false);
    const ok = buildUpdate({ current: s, tier: "standard", accepted: true, budgets });
    expect(ok.ok && ok.body.acceptStandardTerms?.version).toBe(STANDARD_TERMS_VERSION);
  });
  it("does not resend acceptance when a current one exists, and an old version does not count", () => {
    const cur = settings({ standardTermsAcceptedAt: "2026-12-01T00:00:00Z", standardTermsVersion: STANDARD_TERMS_VERSION });
    expect(hasCurrentStandardAcceptance(cur)).toBe(true);
    const r = buildUpdate({ current: cur, tier: "standard", accepted: false, budgets });
    expect(r.ok && r.body.acceptStandardTerms).toBeUndefined();
    expect(hasCurrentStandardAcceptance(settings({ standardTermsAcceptedAt: "x", standardTermsVersion: "old" }))).toBe(false);
  });
  it("refuses to save without a tier", () => {
    expect(buildUpdate({ current: settings(), tier: null, accepted: false, budgets }).ok).toBe(false);
  });
});
