// Pure helpers for /settings/compliance. No network. Wording rule: nothing here may say or imply that the product is
// compliant, certified or attested. "Met" only ever comes from evidence that is on file AND current.
import { COMPLIANCE_CATALOGUE } from "@audit/shared";
import { CreateOrgEvidenceRequestSchema } from "@audit/shared";
import type { ComplianceControl, GapAssessment, GapRow, OrgControlState } from "@audit/shared";

export type Readiness = "met" | "not_met" | "not_assessed";

export const READINESS_LABEL: Record<Readiness, string> = {
  met: "Met (current evidence on file)",
  not_met: "Not met",
  not_assessed: "Not assessed",
};

/**
 * Maps a gap row to readiness. Anything that is not clearly current evidence is NOT "met".
 * A missing row (no assessment available to this page) is "not assessed", never "met".
 */
export function readinessOf(row: Pick<GapRow, "status"> | undefined | null): Readiness {
  if (!row) return "not_assessed";
  switch (row.status) {
    case "evidence_current":
      return "met";
    case "evidence_stale":
      return "not_met";
    default:
      return "not_assessed";
  }
}

export type ControlView = {
  control: ComplianceControl;
  readiness: Readiness;
  /** Where the evidence is kept (reference only). Null when there is none on file. */
  evidenceRef: string | null;
  /** 'customer_attested' when the state comes from evidence your organisation recorded; null when not assessed. */
  basis?: "customer_attested" | null;
};

/** One row per catalogue control. `assessment` is absent today (the API is staff-only), so all rows are not assessed. */
export function buildControlViews(assessment?: GapAssessment | null): ControlView[] {
  const byId = new Map<string, GapRow>((assessment?.rows ?? []).map((r) => [r.controlId, r]));
  return COMPLIANCE_CATALOGUE.map((control) => {
    const row = byId.get(control.id);
    return { control, readiness: readinessOf(row), evidenceRef: row?.latestEvidenceId ?? null };
  });
}

export function summarise(views: readonly ControlView[]): Record<Readiness, number> & { total: number } {
  const out = { met: 0, not_met: 0, not_assessed: 0, total: views.length };
  for (const v of views) out[v.readiness] += 1;
  return out;
}

export type Role = "owner" | "member";

export type OwnerAction = { id: string; label: string };

/**
 * Owner-only actions backed by an existing customer-session endpoint. There are none: every compliance route is
 * staff-token only (x-staff-token). Returns [] for every role until a customer-scoped API exists.
 */
export function ownerActionsFor(_role: Role | undefined): OwnerAction[] {
  return [];
}

/** Places in the product that already hold evidence the owner can use. Links only; nothing is claimed about them. */
export const EVIDENCE_SOURCES: readonly { href: string; label: string; controls: string; note: string }[] = [
  { href: "/settings/audit-log", label: "Audit log (CSV export)", controls: "AC-01, LM-01, AC-05, CF-01", note: "Download the append-only record of who did what." },
  { href: "/settings/support-access/log", label: "Support access log", controls: "AC-05", note: "Every action support staff took or tried under a grant." },
  { href: "/settings/retention", label: "Retention and deletion", controls: "CF-01", note: "How long data is kept and deletion records." },
  { href: "/settings/roles", label: "Roles and members", controls: "AC-01, AC-02", note: "Who has access to your organisation today." },
  { href: "/settings/security", label: "Sign-in security (MFA)", controls: "AC-03", note: "Second-step sign-in for your own account." },
];

export const API_GAPS: readonly string[] = [
  "No customer-session endpoint serves the control catalogue, evidence list or gap assessment. All of /v1/staff/compliance/* needs a staff token, which must never be used in a browser.",
  "No evidence upload or add endpoint for owners (staff POST /v1/staff/compliance/evidence only).",
  "No report or export download for the readiness assessment (staff GET /v1/staff/compliance/assessment and /assessments only).",
  "No per-organisation readiness: the staff assessment is about the operator, not about your organisation.",
];

/** Server per-organisation states -> views. Anything but a 'met' / 'not_met' from the server is not assessed. */
export function viewsFromServer(states: readonly OrgControlState[]): ControlView[] {
  return states.map((s) => ({
    control: s.control,
    readiness: s.readiness === "met" || s.readiness === "not_met" ? s.readiness : "not_assessed",
    evidenceRef: s.latestEvidenceId,
    basis: s.readiness === "not_assessed" ? null : "customer_attested",
  }));
}

export type EvidenceDraft = { controlId: string; kind: string; title: string; note: string; link: string; collectedAt: string };

/** Same schema the API uses (shared), so the browser refuses what the server would refuse. Returns a message or null. */
export function evidenceDraftError(d: EvidenceDraft): string | null {
  if (!d.controlId) return "Choose a control.";
  if (!d.collectedAt) return "Enter the date the evidence was collected.";
  const at = new Date(`${d.collectedAt}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return "Enter a valid collection date.";
  const r = CreateOrgEvidenceRequestSchema.safeParse(toEvidenceRequest(d));
  return r.success ? null : (r.error.issues[0]?.message ?? "Check the fields.");
}

export function toEvidenceRequest(d: EvidenceDraft) {
  return {
    controlId: d.controlId,
    kind: d.kind,
    title: d.title.trim(),
    ...(d.note.trim() ? { note: d.note.trim() } : {}),
    link: d.link.trim(),
    collectedAt: new Date(`${d.collectedAt}T00:00:00Z`).toISOString(),
  };
}
