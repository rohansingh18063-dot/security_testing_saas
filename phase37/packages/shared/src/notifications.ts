// Notification and outbound-webhook wire types (Phase 7c).
//
// The webhook payload is an ALLOW-LISTED envelope: ids, counts, severities, rule ids and a link. It never carries
// source code, file paths, snippets, secret values, AI text or the destination's own signing secret.

import { z } from 'zod';

export const NOTIFICATION_EVENT_KINDS = ['audit.finished', 'regression.detected', 'finding.critical_new', 'test.ping'] as const;
export type NotificationEventKind = (typeof NOTIFICATION_EVENT_KINDS)[number];

export const NOTIFICATION_DESTINATION_KINDS = ['webhook', 'email'] as const;

/** Headers on every outbound webhook delivery. */
export const WEBHOOK_SIGNATURE_HEADER = 'x-audit-signature'; // "t=<unix seconds>,v1=<hex hmac-sha256>"
export const WEBHOOK_EVENT_HEADER = 'x-audit-event';
export const WEBHOOK_DELIVERY_HEADER = 'x-audit-delivery';
/** Receivers should reject signatures older than this (replay window), in seconds. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export const WEBHOOK_PAYLOAD_VERSION = 1;

/** Fixed counts per severity. Keys are the product's severity names. */
export const SeverityCountsSchema = z.object({
  critical: z.number().int().nonnegative(),
  high: z.number().int().nonnegative(),
  medium: z.number().int().nonnegative(),
  low: z.number().int().nonnegative(),
  info: z.number().int().nonnegative(),
});
export type SeverityCounts = z.infer<typeof SeverityCountsSchema>;

export const WebhookPayloadSchema = z
  .object({
    version: z.literal(WEBHOOK_PAYLOAD_VERSION),
    id: z.string().uuid(), // delivery-independent event id (notification_events.id)
    kind: z.enum(NOTIFICATION_EVENT_KINDS),
    createdAt: z.string(),
    orgId: z.string().uuid(),
    projectId: z.string().uuid().nullable(),
    auditId: z.string().uuid().nullable(),
    /** 'manual' | 'monitoring': how the audit was started. */
    trigger: z.enum(['manual', 'monitoring']).nullable(),
    /** Final audit status, verbatim from the engine (five outcome states are never merged). */
    auditStatus: z.string().nullable(),
    newFindings: SeverityCountsSchema.nullable(),
    /** Capped list of up to 10 new critical findings: id + rule id only. */
    criticalFindings: z.array(z.object({ findingId: z.string().uuid(), ruleId: z.string() })).max(10),
    regressedCount: z.number().int().nonnegative(),
    /** Link to the audit in the web app; absent when APP_BASE_URL is not configured. */
    url: z.string().nullable(),
  })
  .strict();
export type WebhookPayload = z.infer<typeof WebhookPayloadSchema>;

// -------------------------------------------------------------- destinations API
export const CreateWebhookDestinationSchema = z
  .object({
    kind: z.literal('webhook'),
    label: z.string().trim().min(1).max(80),
    url: z.string().url().max(2000),
    eventKinds: z.array(z.enum(NOTIFICATION_EVENT_KINDS)).min(1).max(4),
  })
  .strict();
export const CreateEmailDestinationSchema = z
  .object({
    kind: z.literal('email'),
    label: z.string().trim().min(1).max(80),
    emailAddress: z.string().email().max(254),
    eventKinds: z.array(z.enum(NOTIFICATION_EVENT_KINDS)).min(1).max(4),
  })
  .strict();
export const CreateDestinationSchema = z.discriminatedUnion('kind', [CreateWebhookDestinationSchema, CreateEmailDestinationSchema]);
export type CreateDestinationRequest = z.infer<typeof CreateDestinationSchema>;

export const UpdateDestinationSchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    eventKinds: z.array(z.enum(NOTIFICATION_EVENT_KINDS)).min(1).max(4).optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'nothing to update' });
export type UpdateDestinationRequest = z.infer<typeof UpdateDestinationSchema>;

export interface NotificationDestinationDto {
  id: string;
  kind: 'webhook' | 'email';
  label: string;
  /** Host only for webhooks (path and query can carry tokens, so they are never echoed). */
  urlHost: string | null;
  emailAddress: string | null;
  eventKinds: NotificationEventKind[];
  enabled: boolean;
  disabledReason: 'manual' | 'too_many_failures' | 'unsafe_target' | null;
  /** Email only: null means NOT verified and nothing is sent. */
  verifiedAt: string | null;
  consecutiveFailures: number;
  createdAt: string;
}

/** Returned ONCE on webhook creation. The secret cannot be fetched again; only rotation creates a new one. */
export interface CreatedDestinationResponse {
  destination: NotificationDestinationDto;
  signingSecret: string | null;
}

export type DeliveryErrorCode =
  | 'http_4xx'
  | 'http_5xx'
  | 'timeout'
  | 'network'
  | 'blocked_target'
  | 'not_configured'
  | 'unverified_destination'
  | 'destination_disabled'
  | 'decrypt_failed'
  | 'unsafe_payload';

export interface NotificationDeliveryDto {
  id: string;
  destinationId: string;
  eventKind: NotificationEventKind;
  status: 'pending' | 'delivered' | 'failed' | 'skipped';
  attempts: number;
  lastHttpStatus: number | null;
  lastErrorCode: DeliveryErrorCode | null;
  lastAttemptAt: string | null;
  createdAt: string;
}
