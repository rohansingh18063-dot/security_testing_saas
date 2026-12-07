import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WebhookPayloadSchema,
  type DeliveryErrorCode,
  type WebhookPayload,
} from '@audit/shared';
import { DbService } from '../db/db.service';
import { EMAIL_ADAPTER, renderEmail, type EmailAdapter } from './email.adapter';
import { ATTEMPT_TIMEOUT_MS, AUTO_DISABLE_AFTER_FAILURES, classifyAttempt } from './delivery-policy';
import { assertPayloadSafe } from './payload-builder';
import { SecretBox } from './secret-box';
import { WEBHOOK_HTTP_CLIENT, type WebhookHttpClient } from './webhook-http.client';
import { signWebhook } from './webhook-signing';

/** Background work has no user; RLS only needs a UUID-shaped id (same convention as github-support.ts). */
export const NOTIFY_SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

interface LoadedRow {
  delivery_status: string;
  attempts: number;
  event_id: string;
  event_kind: string;
  payload: unknown;
  dest_id: string;
  dest_kind: 'webhook' | 'email';
  url: string | null;
  email_address: string | null;
  secret_ciphertext: Buffer | null;
  enabled: boolean;
  verified_at: Date | null;
}

interface Outcome {
  status: 'delivered' | 'pending' | 'failed' | 'skipped';
  errorCode: DeliveryErrorCode | null;
  httpStatus: number | null;
  retryInSeconds: number | null;
  /** Counts toward the destination's consecutive-failure counter (real attempts that failed). */
  attemptFailed: boolean;
  disable: 'unsafe_target' | null;
}

const skipped = (errorCode: DeliveryErrorCode): Outcome => ({ status: 'skipped', errorCode, httpStatus: null, retryInSeconds: null, attemptFailed: false, disable: null });
const failedNoSend = (errorCode: DeliveryErrorCode): Outcome => ({ status: 'failed', errorCode, httpStatus: null, retryInSeconds: null, attemptFailed: false, disable: null });

/**
 * Delivers ONE outbox delivery. The database transaction is NOT held open during the network call:
 *   tx1 load -> (no tx) send -> tx2 record. The dispatcher's 2-minute lease (notification_claim_due) keeps another
 *   replica away meanwhile; the attempt timeout is 10 s, far below the lease.
 * Nothing logs a URL, payload, header, response body or secret: log lines carry the delivery id and an outcome word.
 */
@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);

  constructor(
    private readonly db: DbService,
    private readonly secrets: SecretBox,
    @Inject(WEBHOOK_HTTP_CLIENT) private readonly http: WebhookHttpClient,
    @Inject(EMAIL_ADAPTER) private readonly email: EmailAdapter,
  ) {}

  async processDelivery(orgId: string, deliveryId: string, now: Date = new Date()): Promise<Outcome['status'] | 'gone'> {
    const ctx = { orgId, userId: NOTIFY_SYSTEM_USER_ID };
    const row = await this.db.withTenant(ctx, async (client) => {
      const res = await client.query<LoadedRow>(
        `SELECT d.status AS delivery_status, d.attempts, e.id AS event_id, e.kind AS event_kind, e.payload,
                n.id AS dest_id, n.kind AS dest_kind, n.url, n.email_address, n.secret_ciphertext, n.enabled, n.verified_at
           FROM notification_deliveries d
           JOIN notification_events e ON e.id = d.event_id
           JOIN notification_destinations n ON n.id = d.destination_id
          WHERE d.id = $1`,
        [deliveryId],
      );
      return res.rows[0] ?? null;
    });
    if (!row || row.delivery_status !== 'pending') return 'gone'; // deleted, or finished by someone else

    const outcome = await this.attempt(row, deliveryId, now);

    await this.db.withTenant(ctx, async (client) => {
      const retryAt = outcome.retryInSeconds === null ? now : new Date(now.getTime() + outcome.retryInSeconds * 1000);
      await client.query(
        `UPDATE notification_deliveries
            SET status = $2, attempts = attempts + 1, last_attempt_at = $3, last_http_status = $4,
                last_error_code = $5, next_attempt_at = $6
          WHERE id = $1`,
        [deliveryId, outcome.status, now, outcome.httpStatus, outcome.errorCode, retryAt],
      );
      if (outcome.status === 'delivered') {
        await client.query(`UPDATE notification_destinations SET consecutive_failures = 0, updated_at = now() WHERE id = $1`, [row.dest_id]);
      } else if (outcome.attemptFailed) {
        // Atomic increment, then switch the destination off once the threshold is passed.
        await client.query(
          `UPDATE notification_destinations
              SET consecutive_failures = consecutive_failures + 1,
                  enabled = CASE WHEN $3::text IS NOT NULL OR consecutive_failures + 1 >= $2 THEN false ELSE enabled END,
                  disabled_reason = CASE WHEN $3::text IS NOT NULL THEN $3::text
                                         WHEN consecutive_failures + 1 >= $2 THEN 'too_many_failures'
                                         ELSE disabled_reason END,
                  updated_at = now()
            WHERE id = $1`,
          [row.dest_id, AUTO_DISABLE_AFTER_FAILURES, outcome.disable],
        );
      }
    });
    this.logger.log(`delivery ${deliveryId}: ${outcome.status}${outcome.errorCode ? ` (${outcome.errorCode})` : ''}`);
    return outcome.status;
  }

  private async attempt(row: LoadedRow, deliveryId: string, now: Date): Promise<Outcome> {
    if (!row.enabled) return skipped('destination_disabled');

    // Re-validate what was stored: the outbox is trusted storage, but this is the last gate before leaving the box.
    const parsed = WebhookPayloadSchema.safeParse(row.payload);
    if (!parsed.success) return failedNoSend('unsafe_payload');
    const payload: WebhookPayload = parsed.data;
    try {
      assertPayloadSafe(payload);
    } catch {
      return failedNoSend('unsafe_payload');
    }

    if (row.dest_kind === 'email') {
      if (!row.verified_at || !row.email_address) return skipped('unverified_destination');
      try {
        const sent = await this.email.send(renderEmail(row.email_address, payload));
        if (sent === 'not_configured') return skipped('not_configured');
        return { status: 'delivered', errorCode: null, httpStatus: null, retryInSeconds: null, attemptFailed: false, disable: null };
      } catch {
        return this.fromResult({ kind: 'network' }, row.attempts + 1);
      }
    }

    // webhook
    if (!row.url || !row.secret_ciphertext) return failedNoSend('not_configured');
    let secret: string;
    try {
      secret = this.secrets.decrypt(row.secret_ciphertext, row.dest_id);
    } catch {
      return failedNoSend('decrypt_failed');
    }
    const body = JSON.stringify(payload);
    const result = await this.http.post({
      url: row.url,
      body,
      timeoutMs: ATTEMPT_TIMEOUT_MS,
      headers: {
        [WEBHOOK_SIGNATURE_HEADER]: signWebhook(secret, body, Math.floor(now.getTime() / 1000)),
        [WEBHOOK_EVENT_HEADER]: payload.kind,
        // A delivery id receivers can use to de-duplicate retries. Stable per delivery row.
        [WEBHOOK_DELIVERY_HEADER]: deliveryId,
      },
    });
    return this.fromResult(result, row.attempts + 1);
  }

  private fromResult(result: Parameters<typeof classifyAttempt>[0], attemptsMade: number): Outcome {
    const d = classifyAttempt(result, attemptsMade);
    return {
      status: d.status,
      errorCode: d.errorCode,
      httpStatus: d.httpStatus,
      retryInSeconds: d.retryInSeconds,
      attemptFailed: d.status !== 'delivered',
      disable: d.errorCode === 'blocked_target' ? 'unsafe_target' : null,
    };
  }
}
