import type { AuditEvent } from '@audit/shared';

/** Redis pub/sub channel carrying "new event stored" notifications for one audit. */
export const auditEventsChannel = (auditId: string): string => `audit-events:${auditId}`;

/** Audit-level events after which the stream is complete and is closed. */
export const TERMINAL_EVENT_TYPES: readonly AuditEvent['type'][] = [
  'audit.completed',
  'audit.failed',
  'audit.cancelled',
];

export const MAX_EVENT_PAYLOAD_BYTES = 8 * 1024;
export const MAX_PAYLOAD_STRING_LENGTH = 500;

export const SSE_KEEPALIVE_MS = 15_000;
export const SSE_MAX_LIFETIME_MS = 2 * 60 * 60 * 1000;
export const SSE_MAX_CONNECTIONS_PER_USER = 10;
/** Rows read per replay query; the drain loop repeats until a page comes back short. */
export const SSE_REPLAY_PAGE_SIZE = 200;

export interface AppendEventInput {
  orgId: string;
  auditId: string;
  type: AuditEvent['type'];
  payload?: Record<string, unknown>;
}

export interface StoredAuditEventRow {
  seq: number;
  type: AuditEvent['type'];
  payload: Record<string, unknown>;
  created_at: Date | string;
}
