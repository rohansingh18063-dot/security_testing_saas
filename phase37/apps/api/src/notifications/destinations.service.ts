import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  CreateDestinationSchema,
  UpdateDestinationSchema,
  type CreatedDestinationResponse,
  type NotificationDeliveryDto,
  type NotificationDestinationDto,
  type NotificationEventKind,
} from '@audit/shared';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { NotificationOutboxService } from './notification-outbox.service';
import { buildWebhookPayload } from './payload-builder';
import { SecretBox, generateSigningSecret } from './secret-box';
import { BlockedTargetError, DNS_RESOLVER, systemResolver, vetWebhookTarget, type DnsResolver } from './ssrf-guard';

const MAX_DESTINATIONS_PER_ORG = 10;
const TEST_COOLDOWN_SECONDS = 60;

interface DestRow {
  id: string;
  kind: 'webhook' | 'email';
  label: string;
  url: string | null;
  email_address: string | null;
  event_kinds: NotificationEventKind[];
  enabled: boolean;
  disabled_reason: NotificationDestinationDto['disabledReason'];
  verified_at: Date | null;
  consecutive_failures: number;
  created_at: Date;
}
const COLS = `id, kind, label, url, email_address, event_kinds, enabled, disabled_reason, verified_at, consecutive_failures, created_at`;

export function toDestinationDto(r: DestRow): NotificationDestinationDto {
  let urlHost: string | null = null;
  if (r.url) {
    try {
      // Host only: the path and query of a webhook URL frequently carry a token.
      urlHost = new URL(r.url).host;
    } catch {
      urlHost = null;
    }
  }
  return {
    id: r.id,
    kind: r.kind,
    label: r.label,
    urlHost,
    emailAddress: r.email_address,
    eventKinds: r.event_kinds,
    enabled: r.enabled,
    disabledReason: r.disabled_reason,
    verifiedAt: r.verified_at?.toISOString() ?? null,
    consecutiveFailures: r.consecutive_failures,
    createdAt: r.created_at.toISOString(),
  };
}

const badRequest = (message: string): BadRequestException => new BadRequestException({ code: 'invalid_request', message });

@Injectable()
export class DestinationsService {
  constructor(
    private readonly db: DbService,
    private readonly secrets: SecretBox,
    private readonly outbox: NotificationOutboxService,
    @Inject(DNS_RESOLVER) private readonly resolver: DnsResolver = systemResolver,
  ) {}

  list(user: AuthUser): Promise<NotificationDestinationDto[]> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<DestRow>(`SELECT ${COLS} FROM notification_destinations WHERE org_id = $1 ORDER BY created_at DESC`, [user.orgId]);
      return res.rows.map(toDestinationDto);
    });
  }

  /** Owner only (controller). The signing secret is in the response ONCE; only ciphertext is stored. */
  async create(user: AuthUser, body: unknown): Promise<CreatedDestinationResponse> {
    const parsed = CreateDestinationSchema.safeParse(body ?? {});
    if (!parsed.success) throw badRequest('Check the destination fields');
    const req = parsed.data;

    let secret: string | null = null;
    let ciphertext: Buffer | null = null;
    const id = randomUUID(); // generated here because the id is the AAD of the encrypted secret

    if (req.kind === 'webhook') {
      if (!this.secrets.isConfigured()) {
        throw new HttpException({ code: 'notifications_not_configured', message: 'Webhooks are not available on this deployment yet' }, HttpStatus.NOT_FOUND);
      }
      try {
        await vetWebhookTarget(req.url, this.resolver); // same rules again at every delivery
      } catch (e) {
        if (e instanceof BlockedTargetError) {
          throw badRequest('That address cannot be used. It must be a public https address.');
        }
        throw e;
      }
      secret = generateSigningSecret();
      ciphertext = this.secrets.encrypt(secret, id);
    }

    const dto = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const count = await client.query<{ n: string }>(`SELECT count(*) AS n FROM notification_destinations WHERE org_id = $1`, [user.orgId]);
      if (Number(count.rows[0]?.n ?? 0) >= MAX_DESTINATIONS_PER_ORG) {
        throw new ConflictException({ code: 'limit_reached', message: `At most ${MAX_DESTINATIONS_PER_ORG} destinations per organization` });
      }
      const ins = await client.query<DestRow>(
        `INSERT INTO notification_destinations (id, org_id, kind, label, url, email_address, secret_ciphertext, event_kinds, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9)
         RETURNING ${COLS}`,
        [
          id,
          user.orgId,
          req.kind,
          req.label,
          req.kind === 'webhook' ? req.url : null,
          req.kind === 'email' ? req.emailAddress : null,
          ciphertext,
          req.eventKinds,
          user.userId,
        ],
      );
      await this.audit(client, user, 'notifications.destination_created', id, { kind: req.kind });
      return toDestinationDto(ins.rows[0]!);
    });
    return { destination: dto, signingSecret: secret };
  }

  async update(user: AuthUser, id: string, body: unknown): Promise<NotificationDestinationDto> {
    const parsed = UpdateDestinationSchema.safeParse(body ?? {});
    if (!parsed.success) throw badRequest('Nothing valid to update');
    const b = parsed.data;
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      // Re-enabling clears the failure counter and the reason: the owner is saying "try again".
      const res = await client.query<DestRow>(
        `UPDATE notification_destinations
            SET label = COALESCE($3, label),
                event_kinds = COALESCE($4::text[], event_kinds),
                enabled = COALESCE($5, enabled),
                disabled_reason = CASE WHEN $5 IS TRUE THEN NULL WHEN $5 IS FALSE THEN 'manual' ELSE disabled_reason END,
                consecutive_failures = CASE WHEN $5 IS TRUE THEN 0 ELSE consecutive_failures END,
                updated_at = now()
          WHERE id = $1 AND org_id = $2
          RETURNING ${COLS}`,
        [id, user.orgId, b.label ?? null, b.eventKinds ?? null, b.enabled ?? null],
      );
      if (res.rows.length === 0) throw new NotFoundException('Destination not found');
      await this.audit(client, user, 'notifications.destination_updated', id, {});
      return toDestinationDto(res.rows[0]!);
    });
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query(`DELETE FROM notification_destinations WHERE id = $1 AND org_id = $2`, [id, user.orgId]);
      if ((res.rowCount ?? 0) === 0) throw new NotFoundException('Destination not found');
      await this.audit(client, user, 'notifications.destination_deleted', id, {});
    });
  }

  /**
   * Sends one 'test.ping' to this destination only. Rate limited per destination. The payload is the normal strict
   * envelope with no audit data, so a test can never leak anything either.
   */
  async sendTest(user: AuthUser, id: string): Promise<{ queued: true }> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const dest = await client.query<{ enabled: boolean }>(`SELECT enabled FROM notification_destinations WHERE id = $1 AND org_id = $2`, [id, user.orgId]);
      if (dest.rows.length === 0) throw new NotFoundException('Destination not found');
      if (!dest.rows[0]!.enabled) throw new ConflictException({ code: 'destination_disabled', message: 'Turn the destination on first' });
      const recent = await client.query(
        `SELECT 1 FROM notification_deliveries d JOIN notification_events e ON e.id = d.event_id
          WHERE d.destination_id = $1 AND e.kind = 'test.ping' AND d.created_at > now() - make_interval(secs => $2) LIMIT 1`,
        [id, TEST_COOLDOWN_SECONDS],
      );
      if (recent.rows.length > 0) {
        throw new HttpException({ code: 'rate_limited', message: 'Wait a minute before sending another test' }, HttpStatus.TOO_MANY_REQUESTS);
      }
      await this.outbox.emit(client, {
        orgId: user.orgId,
        kind: 'test.ping',
        projectId: null,
        auditId: null,
        dedupeKey: `test:${randomUUID()}`,
        onlyDestinationId: id,
        buildPayload: (eventId) =>
          buildWebhookPayload({
            eventId,
            kind: 'test.ping',
            createdAt: new Date(),
            orgId: user.orgId,
            projectId: null,
            auditId: null,
            trigger: null,
            auditStatus: null,
            newFindings: null,
            criticalFindings: [],
            regressedCount: 0,
            appBaseUrl: null,
          }),
      });
    });
    return { queued: true };
  }

  /** Replaces the signing secret. Shown once; the old one stops working immediately. */
  async rotateSecret(user: AuthUser, id: string): Promise<{ signingSecret: string }> {
    if (!this.secrets.isConfigured()) {
      throw new HttpException({ code: 'notifications_not_configured', message: 'Webhooks are not available on this deployment yet' }, HttpStatus.NOT_FOUND);
    }
    const secret = generateSigningSecret();
    const ciphertext = this.secrets.encrypt(secret, id);
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      // secret_ciphertext is in the column-level UPDATE grant (migration 0033) for exactly this statement.
      const res = await client.query(
        `UPDATE notification_destinations SET secret_ciphertext = $3, updated_at = now() WHERE id = $1 AND org_id = $2 AND kind = 'webhook'`,
        [id, user.orgId, ciphertext],
      );
      if ((res.rowCount ?? 0) === 0) throw new NotFoundException('Destination not found');
      await this.audit(client, user, 'notifications.secret_rotated', id, {});
    });
    return { signingSecret: secret };
  }

  listDeliveries(user: AuthUser, limit = 50): Promise<NotificationDeliveryDto[]> {
    const n = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200);
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<{
        id: string;
        destination_id: string;
        kind: NotificationEventKind;
        status: NotificationDeliveryDto['status'];
        attempts: number;
        last_http_status: number | null;
        last_error_code: NotificationDeliveryDto['lastErrorCode'];
        last_attempt_at: Date | null;
        created_at: Date;
      }>(
        `SELECT d.id, d.destination_id, e.kind, d.status, d.attempts, d.last_http_status, d.last_error_code,
                d.last_attempt_at, d.created_at
           FROM notification_deliveries d JOIN notification_events e ON e.id = d.event_id
          WHERE d.org_id = $1 ORDER BY d.created_at DESC LIMIT $2`,
        [user.orgId, n],
      );
      return res.rows.map((r) => ({
        id: r.id,
        destinationId: r.destination_id,
        eventKind: r.kind,
        status: r.status,
        attempts: r.attempts,
        lastHttpStatus: r.last_http_status,
        lastErrorCode: r.last_error_code,
        lastAttemptAt: r.last_attempt_at?.toISOString() ?? null,
        createdAt: r.created_at.toISOString(),
      }));
    });
  }

  private async audit(client: PoolClient, user: AuthUser, action: string, resourceId: string, metadata: Record<string, string>): Promise<void> {
    // Never the URL, address or secret: ids and the destination kind only.
    await client.query(
      `INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'user', $3, 'notification_destination', $4, $5::jsonb)`,
      [user.orgId, user.userId, action, resourceId, JSON.stringify(metadata)],
    );
  }
}
