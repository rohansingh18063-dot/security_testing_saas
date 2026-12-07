import {
  WEBHOOK_PAYLOAD_VERSION,
  WebhookPayloadSchema,
  type NotificationEventKind,
  type SeverityCounts,
  type WebhookPayload,
} from '@audit/shared';

/**
 * Builds the outbound payload from an ALLOW-LIST of fields. The schema is .strict(), so an extra key (a path, a
 * snippet, a title that someone adds later) makes building fail instead of leaking. Defence in depth: the finished
 * JSON is also scanned for secret-looking material and refused if any is found.
 * The destination's own signing secret is never an input to this module.
 */

export interface PayloadInput {
  eventId: string;
  kind: NotificationEventKind;
  createdAt: Date;
  orgId: string;
  projectId: string | null;
  auditId: string | null;
  trigger: 'manual' | 'monitoring' | null;
  auditStatus: string | null;
  newFindings: SeverityCounts | null;
  criticalFindings: { findingId: string; ruleId: string }[];
  regressedCount: number;
  /** From APP_BASE_URL (config), never from user input. */
  appBaseUrl: string | null;
}

export class UnsafePayloadError extends Error {
  constructor() {
    super('payload failed the safety check'); // fixed text: never echo the offending content
    this.name = 'UnsafePayloadError';
  }
}

// Conservative detectors for the most common credential shapes. This is a backstop, not the primary control.
const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/,
  /\bsk_(live|test)_[A-Za-z0-9]{10,}\b/,
  /\bwhsec_[A-Za-z0-9]{10,}\b/,
  /\badwh_[A-Za-z0-9_-]{20,}\b/, // our own signing secrets
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/, // JWT
  /\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S{6,}/i,
];

export function containsSecretLikeText(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

export function buildWebhookPayload(i: PayloadInput): WebhookPayload {
  const candidate = {
    version: WEBHOOK_PAYLOAD_VERSION,
    id: i.eventId,
    kind: i.kind,
    createdAt: i.createdAt.toISOString(),
    orgId: i.orgId,
    projectId: i.projectId,
    auditId: i.auditId,
    trigger: i.trigger,
    auditStatus: i.auditStatus,
    newFindings: i.newFindings,
    criticalFindings: i.criticalFindings.slice(0, 10),
    regressedCount: i.regressedCount,
    url: i.appBaseUrl && i.auditId ? `${i.appBaseUrl.replace(/\/+$/, '')}/audits/${i.auditId}` : null,
  };
  const parsed = WebhookPayloadSchema.parse(candidate); // strict: throws on unknown keys or wrong types
  assertPayloadSafe(parsed);
  return parsed;
}

/** Re-checked again at delivery time for payloads read back from the outbox. */
export function assertPayloadSafe(payload: unknown): void {
  if (containsSecretLikeText(JSON.stringify(payload))) throw new UnsafePayloadError();
}
