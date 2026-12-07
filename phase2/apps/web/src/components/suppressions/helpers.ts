// Pure helpers for the suppressions, baseline, snapshot-diff and standards screens
// (no React, unit-tested in helpers.test.ts). Every rule here only PRE-validates for a
// friendlier message: the API (workstream D, owner d3) and the database stay authoritative.

import { expiryToIso } from "../findings/detail";

export const MIN_REASON = 10;
export const MAX_REASON = 2000;
export const MAX_GLOB = 200;
export const MAX_RULE_ID = 200;

/** Returns an error message, or null when the reason is acceptable. */
export function validateReason(value: string): string | null {
  const len = value.trim().length;
  if (len < MIN_REASON) return `Write at least ${MIN_REASON} characters so the reason is clear later.`;
  if (len > MAX_REASON) return `Keep it under ${MAX_REASON} characters.`;
  return null;
}

/**
 * Path pattern grammar of contract 6: relative, max 200 chars, no "..", and the only wildcards
 * are "*" (inside one folder level) and "**" (any depth). Characters that other glob dialects
 * treat as special ("?", "[", "{", "!") are refused instead of silently meaning something else.
 */
export function validatePathGlob(value: string): string | null {
  const v = value.trim();
  if (v === "") return "Enter the files this applies to, for example src/legacy/**.";
  if (v.length > MAX_GLOB) return `Keep the pattern under ${MAX_GLOB} characters.`;
  if (v.includes("..")) return "A pattern cannot contain two dots in a row (..).";
  if (v.startsWith("/") || v.includes("\\")) return "Use a path relative to the project root with forward slashes, for example src/legacy/**.";
  if (/\*{3,}/.test(v)) return "Use * for one folder level or ** for any depth, not three stars.";
  if (!/^[A-Za-z0-9._\-/*@+~ ]+$/.test(v)) return "Only letters, numbers, . _ - / @ + ~ and the wildcards * and ** are allowed.";
  return null;
}

/** Rule ids look like "javascript.express.security.audit.xss": no spaces, bounded. */
export function validateRuleId(value: string): string | null {
  const v = value.trim();
  if (v === "") return "Enter the rule id, as shown on the finding.";
  if (v.length > MAX_RULE_ID) return `Keep the rule id under ${MAX_RULE_ID} characters.`;
  if (!/^[A-Za-z0-9._:/-]+$/.test(v)) return "A rule id uses letters, numbers and . _ : / - only.";
  return null;
}

export type SuppressionScope = "finding" | "rule_in_path";

export const SCOPE_LABEL: Record<SuppressionScope, string> = {
  finding: "One finding",
  rule_in_path: "One rule in some files",
};

/** Expiry is mandatory for rule-in-path suppressions (they hide future findings too). */
export function validateExpiry(scope: SuppressionScope, dateValue: string, now: Date = new Date()): string | null {
  if (dateValue === "") return scope === "rule_in_path" ? "Choose an end date. A rule in some files cannot be hidden forever." : null;
  return expiryToIso(dateValue, now) === null ? "Pick a date in the future." : null;
}

export interface CreateInput {
  projectId: string;
  scope: SuppressionScope;
  fingerprint?: string | null;
  ruleId?: string;
  pathGlob?: string;
  reason: string;
  /** <input type="date"> value or "". */
  expiryDate: string;
}

export interface SuppressionCreateBody {
  projectId: string;
  scope: SuppressionScope;
  fingerprint?: string;
  ruleId?: string;
  pathGlob?: string;
  reason: string;
  expiresAt?: string;
}

/**
 * Builds the POST body or returns the first validation message. Only fields that belong to the
 * chosen scope are sent (the database CHECK rejects mixed shapes).
 */
export function buildCreateBody(
  input: CreateInput,
  now: Date = new Date(),
): { ok: true; body: SuppressionCreateBody } | { ok: false; error: string } {
  const reasonErr = validateReason(input.reason);
  if (reasonErr) return { ok: false, error: reasonErr };
  const expiryErr = validateExpiry(input.scope, input.expiryDate, now);
  if (expiryErr) return { ok: false, error: expiryErr };
  const expiresAt = input.expiryDate ? (expiryToIso(input.expiryDate, now) ?? undefined) : undefined;
  if (input.scope === "finding") {
    if (!input.fingerprint || !/^[0-9a-f]{64}$/.test(input.fingerprint)) {
      return { ok: false, error: "This finding cannot be identified. Reload the page and try again." };
    }
    return {
      ok: true,
      body: { projectId: input.projectId, scope: "finding", fingerprint: input.fingerprint, reason: input.reason.trim(), ...(expiresAt ? { expiresAt } : {}) },
    };
  }
  const ruleErr = validateRuleId(input.ruleId ?? "");
  if (ruleErr) return { ok: false, error: ruleErr };
  const globErr = validatePathGlob(input.pathGlob ?? "");
  if (globErr) return { ok: false, error: globErr };
  return {
    ok: true,
    body: {
      projectId: input.projectId,
      scope: "rule_in_path",
      ruleId: (input.ruleId ?? "").trim(),
      pathGlob: (input.pathGlob ?? "").trim(),
      reason: input.reason.trim(),
      expiresAt: expiresAt!, // validateExpiry guarantees it is set for this scope
    },
  };
}

export interface SuppressionLike {
  scope: SuppressionScope;
  fingerprint: string | null;
  ruleId: string | null;
  pathGlob: string | null;
  expiresAt: string | null;
  status: "active" | "expired";
}

/** Plain-language "what does this cover" line. Repo-derived text is returned as plain text only. */
export function describeSuppression(s: SuppressionLike): string {
  if (s.scope === "finding") return `One finding (fingerprint ${(s.fingerprint ?? "unknown").slice(0, 12)})`;
  return `Rule ${s.ruleId ?? "unknown"} in files matching ${s.pathGlob ?? "unknown"}`;
}

const DAY_MS = 86_400_000;
export const SOON_DAYS = 7;

export interface ExpiryBadge {
  tone: "expired" | "soon" | "active" | "none";
  label: string;
}

/**
 * Badge text for a suppression. The server's status wins when it says expired; the local clock
 * can only make a badge MORE expired, never revive an expired one.
 */
export function expiryBadge(s: Pick<SuppressionLike, "status" | "expiresAt">, now: Date = new Date()): ExpiryBadge {
  const ms = s.expiresAt ? Date.parse(s.expiresAt) : Number.NaN;
  const valid = !Number.isNaN(ms);
  const date = valid ? new Date(ms).toLocaleDateString() : "";
  if (s.status === "expired" || (valid && ms <= now.getTime())) {
    return { tone: "expired", label: valid ? `Expired on ${date}` : "Expired" };
  }
  if (!valid) return { tone: "none", label: "No end date" };
  const days = Math.ceil((ms - now.getTime()) / DAY_MS);
  if (days <= SOON_DAYS) return { tone: "soon", label: days <= 1 ? "Ends within a day" : `Ends in ${days} days` };
  return { tone: "active", label: `Ends on ${date}` };
}

/** Active ones first (soonest end first, no end last), then expired (most recent first). */
export function sortSuppressions<T extends Pick<SuppressionLike, "status" | "expiresAt">>(list: readonly T[]): T[] {
  const t = (s: T) => (s.expiresAt ? new Date(s.expiresAt).getTime() : Number.POSITIVE_INFINITY);
  return [...list].sort((a, b) => {
    if (a.status !== b.status) return a.status === "active" ? -1 : 1;
    return a.status === "active" ? t(a) - t(b) : t(b) - t(a);
  });
}

// ---- Baseline -------------------------------------------------------------------------

export interface BaselineBody {
  auditId: string;
  reason: string;
}

export function buildBaselineBody(auditId: string, reason: string): { ok: true; body: BaselineBody } | { ok: false; error: string } {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(auditId)) return { ok: false, error: "No audit is selected." };
  const err = validateReason(reason);
  return err ? { ok: false, error: err } : { ok: true, body: { auditId, reason: reason.trim() } };
}

/** Sentence for the baseline result; the count comes from the API. */
export function baselineResultText(applied: number): string {
  if (applied === 0) return "Nothing changed. There were no open findings to mark as accepted risk.";
  return `${applied} ${applied === 1 ? "finding was" : "findings were"} marked as accepted risk. The reason was saved on each one.`;
}

// ---- Snapshot diff ----------------------------------------------------------------------

export type SnapshotDiffResponse =
  | { available: true; added: string[]; removed: string[]; changed: string[]; unchangedCount: number }
  | { available: false; reason: string };

export const DIFF_LIST_LIMIT = 20;

export interface DiffView {
  kind: "unavailable" | "identical" | "changes";
  headline: string;
  detail: string | null;
  total: number;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Headline such as "12 files changed since the last upload". "Unavailable" is never shown as "no changes". */
export function summariseDiff(d: SnapshotDiffResponse): DiffView {
  if (!d.available) return { kind: "unavailable", headline: "Cannot compare with the last upload", detail: d.reason, total: 0 };
  const total = d.added.length + d.removed.length + d.changed.length;
  if (total === 0) {
    return { kind: "identical", headline: "No files changed since the last upload", detail: `${plural(d.unchangedCount, "file is", "files are")} the same.`, total };
  }
  const parts: string[] = [];
  if (d.changed.length) parts.push(`${d.changed.length} edited`);
  if (d.added.length) parts.push(`${d.added.length} added`);
  if (d.removed.length) parts.push(`${d.removed.length} removed`);
  return {
    kind: "changes",
    headline: `${plural(total, "file", "files")} changed since the last upload`,
    detail: `${parts.join(", ")}; ${d.unchangedCount} unchanged.`,
    total,
  };
}

/** Caps a path list for display and says how many were left out. */
export function limitList(items: readonly string[], limit: number = DIFF_LIST_LIMIT): { shown: string[]; hidden: number } {
  return { shown: items.slice(0, limit), hidden: Math.max(0, items.length - limit) };
}

// ---- Standards ----------------------------------------------------------------------------

export const STANDARD_OPTIONS = [
  { key: "owasp_top10_2021", label: "OWASP Top 10 (2021)" },
  { key: "owasp_api_top10_2023", label: "OWASP API Security Top 10 (2023)" },
] as const;
export type StandardKey = (typeof STANDARD_OPTIONS)[number]["key"];

/** Shown on every standards screen, whatever the API sends. The API text is shown in addition. */
export const STANDARDS_DISCLAIMER =
  "This is not a compliance statement. A category marked assessed means at least one check we run looks at that kind of problem. It does not mean the category is covered in full, and it does not mean your project meets the standard. A category marked not assessed has not been looked at by us at all.";

export interface StandardsCategory {
  id: string;
  name: string;
  assessment: "assessed" | "not_assessed";
  findingCount: number;
  reason: string | null;
}

export interface CategoryView {
  statusLabel: string;
  resultText: string;
  assessed: boolean;
}

/** Text for one category. An assessed category with zero findings is NEVER "passed" or "secure". */
export function categoryView(c: StandardsCategory): CategoryView {
  if (c.assessment === "not_assessed") {
    return { statusLabel: "Not assessed", assessed: false, resultText: c.reason ?? "None of the checks we run look at this category yet." };
  }
  return {
    statusLabel: "Assessed",
    assessed: true,
    resultText: c.findingCount === 0 ? "No issues found in assessed scope" : `${plural(c.findingCount, "finding", "findings")} in assessed scope`,
  };
}

export function summariseStandards(categories: readonly StandardsCategory[]): string {
  const assessed = categories.filter((c) => c.assessment === "assessed").length;
  const not = categories.length - assessed;
  return `${assessed} of ${categories.length} categories are looked at by at least one check we run. ${not} ${not === 1 ? "is" : "are"} not assessed.`;
}

export function standardsQuery(standard: StandardKey, projectId: string | null): string {
  const p = new URLSearchParams({ standard });
  if (projectId) p.set("projectId", projectId);
  return p.toString();
}
