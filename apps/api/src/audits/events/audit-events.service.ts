import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PoolClient } from 'pg';
import IORedis from 'ioredis';
import type { Env } from '../../config/env.schema';
import {
  AppendEventInput,
  auditEventsChannel,
  MAX_EVENT_PAYLOAD_BYTES,
  MAX_PAYLOAD_STRING_LENGTH,
} from './audit-events.types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Keys whose values must never be persisted into a stream every org member can read.
const SENSITIVE_KEY_RE = /secret|token|password|passwd|authorization|cookie|api[-_]?key|private[-_]?key/i;
const MAX_DEPTH = 6;

function assertUuid(name: string, value: unknown): asserts value is string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    // Do not echo the value.
    throw new Error(`${name} must be a UUID`);
  }
}

function sanitize(value: unknown, depth: number): unknown {
  if (typeof value === 'string') {
    return value.length > MAX_PAYLOAD_STRING_LENGTH ? `${value.slice(0, MAX_PAYLOAD_STRING_LENGTH)}...[truncated]` : value;
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => sanitize(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? '[redacted]' : sanitize(v, depth + 1);
    }
    return out;
  }
  return undefined; // functions, symbols, bigint, undefined: dropped
}

/** Truncates long strings, redacts secret-looking keys and caps the serialised size at 8 KiB. */
export function sanitizePayload(payload: Record<string, unknown> | undefined): Record<string, unknown> {
  const clean = (sanitize(payload ?? {}, 0) ?? {}) as Record<string, unknown>;
  if (Buffer.byteLength(JSON.stringify(clean), 'utf8') > MAX_EVENT_PAYLOAD_BYTES) {
    return { truncated: true };
  }
  return clean;
}

/**
 * Append-only audit event log. append() runs inside the caller's transaction so the event commits
 * atomically with the state change it describes; notify() must be called only AFTER commit.
 */
@Injectable()
export class AuditEventsService implements OnModuleDestroy {
  private readonly logger = new Logger(AuditEventsService.name);
  private readonly publisher: IORedis;

  constructor(config: ConfigService<Env, true>) {
    // Dedicated publisher connection (a subscribed connection cannot publish).
    this.publisher = new IORedis(config.get('REDIS_URL', { infer: true }));
    this.publisher.on('error', (err: Error) => this.logger.warn(`Redis publisher error: ${err.message}`));
  }

  /**
   * Inserts the next event for the audit. The audits row is locked FOR UPDATE so concurrent
   * appenders serialise and seq stays gap-free and unique (audit_events unique(audit_id, seq)).
   * Runs under the caller's tenant context, so RLS hides other orgs' audits.
   */
  async append(client: PoolClient, e: AppendEventInput): Promise<{ seq: number }> {
    assertUuid('orgId', e.orgId);
    assertUuid('auditId', e.auditId);
    const locked = await client.query('SELECT id FROM audits WHERE id = $1 FOR UPDATE', [e.auditId]);
    if (locked.rowCount === 0) throw new Error('audit not found');

    const payload = sanitizePayload(e.payload);
    const res = await client.query<{ seq: number }>(
      `INSERT INTO audit_events (org_id, audit_id, seq, type, payload)
       SELECT $1::uuid, $2::uuid, COALESCE(MAX(seq), 0) + 1, $3::text, $4::jsonb
         FROM audit_events WHERE audit_id = $2::uuid
       RETURNING seq`,
      [e.orgId, e.auditId, e.type, JSON.stringify(payload)],
    );
    return { seq: Number(res.rows[0]!.seq) };
  }

  /**
   * Wakes SSE listeners. Best effort: events are already durable, and clients replay from the
   * database on reconnect, so a lost notification only delays delivery.
   */
  async notify(auditId: string, seq: number): Promise<void> {
    assertUuid('auditId', auditId);
    try {
      await this.publisher.publish(auditEventsChannel(auditId), String(seq));
    } catch (err) {
      this.logger.warn(`Event notify failed: ${(err as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.publisher.disconnect();
  }
}
