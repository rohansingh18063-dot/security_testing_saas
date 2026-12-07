import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { NotificationEventKind, WebhookPayload } from '@audit/shared';
import { assertPayloadSafe } from './payload-builder';

export interface EmitInput {
  orgId: string;
  kind: NotificationEventKind;
  projectId: string | null;
  auditId: string | null;
  /** Called with the event id (the payload carries it) and must return the finished, validated payload. */
  buildPayload: (eventId: string) => WebhookPayload;
  /** Same key => same event. For audit events: `${kind}:${auditId}`. */
  dedupeKey: string;
  /** When set, only this destination gets a delivery (used by "send a test"). */
  onlyDestinationId?: string;
}

/**
 * Transactional outbox: the event row and its delivery rows are written on the CALLER's tenant client, so for audits
 * they commit atomically with the finish transaction (an audit that finished always has its events; a rolled-back
 * finish leaves none). Network I/O never happens here; the dispatcher does it later.
 */
@Injectable()
export class NotificationOutboxService {
  /** Returns the event id, or null when this dedupe key was already emitted (a replay: nothing is created twice). */
  async emit(client: PoolClient, i: EmitInput): Promise<string | null> {
    const eventId = randomUUID();
    const payload = i.buildPayload(eventId);
    assertPayloadSafe(payload); // refuses to even store a payload that looks like it carries a credential

    const ins = await client.query<{ id: string }>(
      `INSERT INTO notification_events (id, org_id, kind, project_id, audit_id, payload, dedupe_key)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (org_id, dedupe_key) DO NOTHING
       RETURNING id`,
      [eventId, i.orgId, i.kind, i.projectId, i.auditId, JSON.stringify(payload), i.dedupeKey],
    );
    if (ins.rows.length === 0) return null;

    // One delivery per enabled destination subscribed to this kind. UNIQUE (event_id, destination_id) backs it up.
    await client.query(
      `INSERT INTO notification_deliveries (org_id, event_id, destination_id)
       SELECT $1, $2, d.id
         FROM notification_destinations d
        WHERE d.org_id = $1 AND d.enabled = true
          AND (   ($4::uuid IS NULL AND $3::text = ANY (d.event_kinds))
               OR d.id = $4::uuid)
       ON CONFLICT (event_id, destination_id) DO NOTHING`,
      [i.orgId, eventId, i.kind, i.onlyDestinationId ?? null],
    );
    return eventId;
  }
}
