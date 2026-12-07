// Pure display helpers for the finding detail page (no React, unit-tested).
// Shapes are structural (not imported) so the helpers accept whatever the API returns and fail soft.

export type FindingActionKey = "acknowledge" | "accept_risk" | "false_positive" | "reopen";

export const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  acknowledged: "Acknowledged",
  accepted_risk: "Risk accepted",
  false_positive: "False positive",
  verified_resolved: "Verified resolved",
  reopened: "Reopened",
};

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? "Unknown status";
}

/**
 * Hint for which buttons to show. The API enforces the real transition table (and a database
 * trigger repeats it), so a stale button only produces an error message, never a wrong state.
 * There is deliberately no manual "resolved" action.
 */
export function availableActions(status: string): FindingActionKey[] {
  switch (status) {
    case "open":
    case "reopened":
      return ["acknowledge", "accept_risk", "false_positive"];
    case "acknowledged":
      return ["accept_risk", "false_positive", "reopen"];
    case "accepted_risk":
    case "false_positive":
    case "verified_resolved":
      return ["reopen"];
    default:
      return [];
  }
}

export const ACTION_LABEL: Record<FindingActionKey, string> = {
  acknowledge: "Acknowledge",
  accept_risk: "Accept risk",
  false_positive: "Mark false positive",
  reopen: "Reopen",
};

export function actionNeedsJustification(a: FindingActionKey): boolean {
  return a === "accept_risk" || a === "false_positive";
}

export const MIN_JUSTIFICATION = 10;
export const MAX_JUSTIFICATION = 2000;

/** Returns an error message, or null when the justification is acceptable. */
export function validateJustification(value: string): string | null {
  const len = value.trim().length;
  if (len < MIN_JUSTIFICATION) return `Write at least ${MIN_JUSTIFICATION} characters so the reason is clear later.`;
  if (len > MAX_JUSTIFICATION) return `Keep it under ${MAX_JUSTIFICATION} characters.`;
  return null;
}

/** <input type="date"> value (YYYY-MM-DD, local) -> ISO timestamp at end of that day; null if empty/invalid/past. */
export function expiryToIso(dateValue: string, now: Date = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return null;
  const d = new Date(`${dateValue}T23:59:59`);
  if (Number.isNaN(d.getTime()) || d.getTime() <= now.getTime()) return null;
  return d.toISOString();
}

export const SEVERITY_MEANING: Record<string, string> = {
  critical: "Fix this first. It can probably be used right away to cause serious harm.",
  high: "Fix this soon. It is a serious weakness that could be used against the project.",
  medium: "Plan a fix. It weakens the project, but exploiting it usually needs more conditions.",
  low: "Fix when convenient. The risk is small on its own.",
  info: "For your information. This is not a weakness by itself.",
};

const SIGNAL_LABEL: Record<string, string> = {
  cvss: "CVSS score",
  cvssScore: "CVSS score",
  epss: "EPSS (likelihood of exploitation)",
  kev: "Known-exploited list (KEV)",
  reachability: "Reachability (whether the code path is used)",
};

export function signalLabel(key: string): string {
  return SIGNAL_LABEL[key] ?? key;
}

export interface BasisLike {
  rubricVersion?: unknown;
  scannerSeverity?: unknown;
  cvssScore?: unknown;
  epss?: unknown;
  kev?: unknown;
  reachability?: unknown;
  unavailableSignals?: unknown;
  adjustments?: unknown;
}

export interface BasisLine {
  label: string;
  value: string;
}

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** Plain-language lines for "How severity was decided". Missing signals are said out loud, never hidden. */
export function describeSeverityBasis(basis: BasisLike | null | undefined): {
  lines: BasisLine[];
  unavailable: string[];
  adjustments: string[];
  rubric: string | null;
} {
  const b = basis ?? {};
  const unavailable = Array.isArray(b.unavailableSignals)
    ? b.unavailableSignals.filter((s): s is string => typeof s === "string").map(signalLabel)
    : [];
  const lines: BasisLine[] = [];
  lines.push({
    label: "Scanner rating",
    value: typeof b.scannerSeverity === "string" ? cap(b.scannerSeverity) : "Not recorded",
  });
  lines.push({
    label: "CVSS score",
    value: typeof b.cvssScore === "number" && Number.isFinite(b.cvssScore) ? b.cvssScore.toFixed(1) : "Not available",
  });
  lines.push({
    label: "EPSS (likelihood of exploitation)",
    value: typeof b.epss === "number" && Number.isFinite(b.epss) ? `${(b.epss * 100).toFixed(1)}%` : "Not available",
  });
  lines.push({
    label: "Known-exploited list (KEV)",
    value: b.kev === true ? "Listed as exploited in the wild" : b.kev === false ? "Not listed" : "Not available",
  });
  lines.push({
    label: "Reachability",
    value:
      b.reachability === "reachable"
        ? "The vulnerable code appears to be used"
        : b.reachability === "unreachable"
          ? "The vulnerable code does not appear to be used"
          : "Not checked",
  });
  const adjustments: string[] = [];
  if (Array.isArray(b.adjustments)) {
    for (const a of b.adjustments) {
      if (typeof a !== "object" || a === null) continue;
      const r = a as Record<string, unknown>;
      if (typeof r.from !== "string" || typeof r.to !== "string") continue;
      const reason = typeof r.reason === "string" && r.reason ? ` ${r.reason}` : "";
      adjustments.push(`Changed from ${cap(r.from)} to ${cap(r.to)}.${reason}`);
    }
  }
  return { lines, unavailable, adjustments, rubric: typeof b.rubricVersion === "string" ? b.rubricVersion : null };
}

export interface EventLike {
  id: string;
  type: string;
  actorUserId: string | null;
  justification: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

const EVENT_LABEL: Record<string, string> = {
  detected: "First detected",
  seen: "Seen again in an audit",
  acknowledge: "Acknowledged",
  acknowledged: "Acknowledged",
  accept_risk: "Risk accepted",
  risk_accepted: "Risk accepted",
  false_positive: "Marked as false positive",
  reopen: "Reopened by a person",
  reopened: "Reopened",
  verified: "Verified resolved by an audit",
};

export function eventLabel(type: string): string {
  return EVENT_LABEL[type] ?? cap(type.replace(/[_.]+/g, " "));
}

export interface VerificationEvidence {
  auditId: string | null;
  scanner: string | null;
  scannerVersion: string | null;
  at: string;
}

/** The 'verified' event, if any. "Verified resolved" may be shown only when this is non-null. */
export function verificationEvidence(events: readonly EventLike[]): VerificationEvidence | null {
  // Newest verified event wins; events arrive in any order so compare by time.
  let best: EventLike | null = null;
  for (const e of events) {
    if (e.type !== "verified") continue;
    if (!best || e.createdAt > best.createdAt) best = e;
  }
  if (!best) return null;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    auditId: str(best.payload.auditId),
    scanner: str(best.payload.scanner),
    scannerVersion: str(best.payload.scannerVersion),
    at: best.createdAt,
  };
}

/** Status text for chips: "Verified resolved" only with evidence, otherwise an honest label. */
export function displayStatus(status: string, hasEvidence: boolean): string {
  if (status === "verified_resolved" && !hasEvidence) return "Resolved (no evidence recorded)";
  return statusLabel(status);
}

/** Newest first. */
export function sortEventsDesc<T extends { createdAt: string }>(events: readonly T[]): T[] {
  return [...events].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

export function fixText(pkg: { name: string; installedVersion: string; fixedVersion: string | null } | null): string | null {
  if (!pkg) return null;
  return pkg.fixedVersion
    ? `Upgrade ${pkg.name} from ${pkg.installedVersion} to ${pkg.fixedVersion} or later, then run the audit again.`
    : `No fixed version of ${pkg.name} is known yet. Check the package's releases, or replace it.`;
}
