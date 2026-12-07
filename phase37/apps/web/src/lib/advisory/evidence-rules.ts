// Pure rules for advisory (module 14/17/18) evidence. Advisory modules can never look "passed": the best state
// is "evidence recorded (not verified by us)". Limits mirror EvidenceCreateRequestSchema in packages/shared.

import type { EvidenceCreateRequest, EvidenceItemDto, EvidenceStatus, SlotStatus } from "./types";

export const ITEM_STATUS_LABEL: Record<EvidenceStatus, string> = {
  valid: "Evidence recorded, current (not verified by us)",
  expired: "Expired, not counted",
  revoked: "Withdrawn, not counted",
};

export const SLOT_STATUS_LABEL: Record<SlotStatus, string> = {
  evidence_current: "Evidence recorded, current (not verified by us)",
  evidence_expired: "Only expired evidence, not counted",
  no_evidence: "No evidence recorded",
};

/** Unknown values fall back to the least favourable label. */
export function slotLabel(s: unknown): string {
  return typeof s === "string" && s in SLOT_STATUS_LABEL ? SLOT_STATUS_LABEL[s as SlotStatus] : SLOT_STATUS_LABEL.no_evidence;
}
export function itemLabel(s: unknown): string {
  return typeof s === "string" && s in ITEM_STATUS_LABEL ? ITEM_STATUS_LABEL[s as EvidenceStatus] : ITEM_STATUS_LABEL.expired;
}

/** Hub summary: counts only, never a pass. */
export function slotSummary(slots: readonly { slotStatus: string }[]): { total: number; current: number } {
  return { total: slots.length, current: slots.filter((s) => s.slotStatus === "evidence_current").length };
}

export function canWithdraw(item: Pick<EvidenceItemDto, "revokedAt">): boolean {
  return item.revokedAt === null;
}

// Heuristic secret detector. The API rejects secrets too; this only stops an obvious paste before it leaves the
// browser. It is not a guarantee, and the form says so.
const SECRET_PATTERNS: readonly RegExp[] = [
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\./,
  /\b(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S{8,}/i,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i, // user:password@host in a URL
];

export function looksLikeSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

export const LIMITS = { title: 200, note: 2000, attestation: 2000, owner: 120, url: 2000, rules: 20000, review: 1000 } as const;

export interface EvidenceFormValues {
  kind: "link" | "attestation";
  title: string;
  note: string;
  linkUrl: string;
  attestationText: string;
  ownerLabel: string;
  evidenceDate: string;
  expiresAt: string;
}

export type EvidenceField = keyof EvidenceFormValues;
export interface ValidationResult {
  ok: boolean;
  errors: Partial<Record<EvidenceField, string>>;
}

export function isRealIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export function validateEvidence(v: EvidenceFormValues): ValidationResult {
  const errors: ValidationResult["errors"] = {};
  const title = v.title.trim();
  if (title.length === 0) errors.title = "Enter a short title.";
  else if (title.length > LIMITS.title) errors.title = `Keep the title under ${LIMITS.title} characters.`;
  if (v.note.length > LIMITS.note) errors.note = `Keep the note under ${LIMITS.note} characters.`;
  if (v.ownerLabel.trim().length === 0) errors.ownerLabel = "Say who owns this evidence (a name or team).";
  else if (v.ownerLabel.trim().length > LIMITS.owner) errors.ownerLabel = `Keep the owner under ${LIMITS.owner} characters.`;
  if (v.kind === "link") {
    const u = v.linkUrl.trim();
    if (u.length === 0) errors.linkUrl = "Enter the link.";
    else if (!u.startsWith("https://") || /\s/.test(u)) errors.linkUrl = "Use a link that starts with https://";
    else if (u.length > LIMITS.url) errors.linkUrl = "That link is too long.";
    else if (/[?#].*(token|key|secret|password|sig)=/i.test(u)) {
      errors.linkUrl = "This link seems to include an access token. Use a link that needs a normal sign-in.";
    }
  } else {
    const a = v.attestationText.trim();
    if (a.length === 0) errors.attestationText = "Write the statement you are attesting to.";
    else if (a.length > LIMITS.attestation) errors.attestationText = `Keep the statement under ${LIMITS.attestation} characters.`;
  }
  if (!isRealIsoDate(v.evidenceDate)) errors.evidenceDate = "Enter the date this evidence is from.";
  if (!isRealIsoDate(v.expiresAt)) errors.expiresAt = "Enter a date when this evidence should be looked at again.";
  else if (isRealIsoDate(v.evidenceDate) && v.expiresAt < v.evidenceDate) {
    errors.expiresAt = "The review date cannot be before the evidence date.";
  }
  if ([v.title, v.note, v.attestationText, v.ownerLabel].some(looksLikeSecret)) {
    errors.note = "This looks like it contains a secret (key, token or password). Describe where the evidence is instead of pasting it.";
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

/** Builds the exact body of POST /v1/advisory/evidence (strict schema: no extra keys, no empty optionals). */
export function toCreateRequest(projectId: string, itemKey: string, v: EvidenceFormValues): EvidenceCreateRequest {
  const note = v.note.trim();
  return {
    projectId,
    itemKey,
    kind: v.kind,
    title: v.title.trim(),
    ownerLabel: v.ownerLabel.trim(),
    evidenceDate: v.evidenceDate,
    expiresAt: v.expiresAt,
    ...(note ? { note } : {}),
    ...(v.kind === "link" ? { linkUrl: v.linkUrl.trim() } : { attestationText: v.attestationText.trim() }),
  };
}
