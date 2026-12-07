// Pure helpers for the Findings list: filter state -> API query string (no React, unit-tested).
// The API (contract: GET /v1/findings) is the authority on values; this file only makes sure the
// UI never sends an unknown severity/status/module and never sends empty parameters.

export const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export const STATUSES = ["open", "acknowledged", "accepted_risk", "false_positive", "verified_resolved", "reopened"] as const;
/** Modules that have a scanner producing findings (01 AppSec, 05 Dependencies, 06 Secrets, 13 Infrastructure). */
export const FINDING_MODULE_IDS = ["01", "02", "05", "06", "11", "12", "13", "19", "20"] as const;
/**
 * OWASP Top 10 2021 labels, written the same way the API stores them in `standards.owaspTop10`
 * (contract: ids like 'A03:2021 Injection'). If the API's OWASP_LABELS wording differs, the filter
 * would match nothing, so keep this list in step with packages/shared standards.ts.
 */
export const OWASP_STANDARDS = [
  "A01:2021 Broken Access Control",
  "A02:2021 Cryptographic Failures",
  "A03:2021 Injection",
  "A04:2021 Insecure Design",
  "A05:2021 Security Misconfiguration",
  "A06:2021 Vulnerable and Outdated Components",
  "A07:2021 Identification and Authentication Failures",
  "A08:2021 Software and Data Integrity Failures",
  "A09:2021 Security Logging and Monitoring Failures",
  "A10:2021 Server-Side Request Forgery",
] as const;

export const PAGE_SIZE = 50;
export const MAX_SEARCH_LENGTH = 200;

export interface FindingFilters {
  projectId: string;
  moduleId: string;
  severity: string;
  status: string;
  standard: string;
  q: string;
}

export const EMPTY_FILTERS: FindingFilters = { projectId: "", moduleId: "", severity: "", status: "", standard: "", q: "" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function oneOf(value: unknown, allowed: readonly string[]): string {
  return typeof value === "string" && allowed.includes(value) ? value : "";
}

/** Keeps only valid values; anything else becomes "" (no filter). Accepts unknown input (saved views). */
export function sanitizeFilters(input: unknown): FindingFilters {
  const o = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const q = typeof o.q === "string" ? o.q.trim().slice(0, MAX_SEARCH_LENGTH) : "";
  return {
    projectId: typeof o.projectId === "string" && UUID_RE.test(o.projectId) ? o.projectId : "",
    moduleId: oneOf(o.moduleId, FINDING_MODULE_IDS),
    severity: oneOf(o.severity, SEVERITIES),
    status: oneOf(o.status, STATUSES),
    standard: oneOf(o.standard, OWASP_STANDARDS),
    q,
  };
}

export function hasActiveFilters(f: FindingFilters): boolean {
  const s = sanitizeFilters(f);
  return Object.values(s).some((v) => v !== "");
}

/** Query string without the leading "?" (empty string when nothing is set). Offset 0 is omitted. */
export function buildFindingsQuery(filters: FindingFilters, page: { limit?: number; offset?: number } = {}): string {
  const f = sanitizeFilters(filters);
  const sp = new URLSearchParams();
  if (f.projectId) sp.set("projectId", f.projectId);
  if (f.moduleId) sp.set("moduleId", f.moduleId);
  if (f.severity) sp.set("severity", f.severity);
  if (f.status) sp.set("status", f.status);
  if (f.standard) sp.set("standard", f.standard);
  if (f.q) sp.set("q", f.q);
  const limit = Math.min(100, Math.max(1, Math.floor(page.limit ?? PAGE_SIZE)));
  const offset = Math.max(0, Math.floor(page.offset ?? 0));
  sp.set("limit", String(limit));
  if (offset > 0) sp.set("offset", String(offset));
  return sp.toString();
}

/** Query string for the CSV export: the same filters, no paging (the API decides the export size). */
export function buildExportQuery(filters: FindingFilters): string {
  const sp = new URLSearchParams(buildFindingsQuery(filters));
  sp.delete("limit");
  sp.delete("offset");
  return sp.toString();
}

/** Statuses for which "Acknowledge" is a valid step (the API still decides). */
export function canBulkAcknowledge(status: string): boolean {
  return status === "open" || status === "reopened";
}
