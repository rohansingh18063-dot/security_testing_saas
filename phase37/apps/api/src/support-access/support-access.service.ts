import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { CreateSupportGrantRequest, SupportActionDto, SupportGrantDto, SupportGrantState, SupportScope } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';

type GrantRow = {
  id: string;
  scopes: SupportScope[];
  reason: string;
  ticket_ref: string | null;
  staff_id: string | null;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  state: SupportGrantState;
};

/** `state` is computed by Postgres (now() there), so the UI cannot show "active" for a grant the DB treats as expired. */
const GRANT_COLS = `id, scopes, reason, ticket_ref, staff_id, created_at, expires_at, revoked_at,
  CASE WHEN revoked_at IS NOT NULL THEN 'revoked' WHEN expires_at <= now() THEN 'expired' ELSE 'active' END AS state`;

export function toGrantDto(r: GrantRow): SupportGrantDto {
  return {
    id: r.id,
    scopes: r.scopes,
    reason: r.reason,
    ticketRef: r.ticket_ref,
    staffId: r.staff_id,
    createdAt: r.created_at.toISOString(),
    expiresAt: r.expires_at.toISOString(),
    revokedAt: r.revoked_at ? r.revoked_at.toISOString() : null,
    state: r.state,
  };
}

export type StaffAuditLogEntry = {
  id: string;
  action: string;
  actorType: string;
  resourceType: string | null;
  resourceId: string | null;
  createdAt: string;
};

/**
 * Consent-based support access.
 *  - Default: no grant row = no access for staff. Nothing here can create access except a customer OWNER (controller).
 *  - A grant is scoped (allow-list in 0034; no source code / secrets scope exists), lives at most 7 days, is
 *    revocable at any time, and its expiry is enforced by Postgres inside support_access_authorize().
 *  - Every staff use AND every denied attempt is recorded by that function, visible to the customer in
 *    support_access_actions and in their audit log (actor_type 'support').
 *  - Staff data access goes ONLY through authorize() below; there is no other staff read path in this module.
 */
@Injectable()
export class SupportAccessService {
  constructor(private readonly db: DbService) {}

  /* ------------------------------------------------------------------ customer side (tenant context) */

  async createGrant(user: AuthUser, req: CreateSupportGrantRequest): Promise<SupportGrantDto> {
    const scopes = [...new Set(req.scopes)];
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const { rows } = await client.query(
        `INSERT INTO support_access_grants (org_id, granted_by, staff_id, ticket_ref, reason, scopes, expires_at)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::text[], now() + make_interval(hours => $7::int))
         RETURNING ${GRANT_COLS}`,
        [user.orgId, user.userId, req.staffId ?? null, req.ticketRef ?? null, req.reason, scopes, req.hours],
      );
      const grant = toGrantDto(rows[0] as GrantRow);
      // Free-text reason stays in the grant row; the log gets labels only.
      await client.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
         VALUES ($1::uuid, $2::uuid, 'support_access.granted', 'support_access', $3::uuid, $4::jsonb)`,
        [user.orgId, user.userId, grant.id, JSON.stringify({ scopes, hours: req.hours, staffRestricted: !!req.staffId })],
      );
      return grant;
    });
  }

  async listGrants(user: AuthUser): Promise<SupportGrantDto[]> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const { rows } = await client.query(
        `SELECT ${GRANT_COLS} FROM support_access_grants ORDER BY created_at DESC LIMIT 100`,
      );
      return (rows as GrantRow[]).map(toGrantDto);
    });
  }

  /** Revokes immediately. Takes effect on the very next staff call (authorize reads the row each time). */
  async revokeGrant(user: AuthUser, id: string): Promise<void> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const cur = await client.query(`SELECT revoked_at FROM support_access_grants WHERE id = $1::uuid`, [id]);
      if (cur.rows.length === 0) throw new NotFoundException('Grant not found');
      if (cur.rows[0].revoked_at) throw new ConflictException('This grant is already revoked');
      await client.query(
        `UPDATE support_access_grants SET revoked_at = now(), revoked_by = $2::uuid WHERE id = $1::uuid AND revoked_at IS NULL`,
        [id, user.userId],
      );
      await client.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
         VALUES ($1::uuid, $2::uuid, 'support_access.revoked', 'support_access', $3::uuid, '{}'::jsonb)`,
        [user.orgId, user.userId, id],
      );
    });
  }

  async listActions(user: AuthUser, limit = 100): Promise<SupportActionDto[]> {
    const n = Math.min(Math.max(Math.trunc(limit) || 100, 1), 500);
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const { rows } = await client.query(
        `SELECT id, grant_id, staff_id, scope, action, resource_type, resource_id, outcome, denial_reason, created_at
           FROM support_access_actions ORDER BY created_at DESC LIMIT $1`,
        [n],
      );
      return rows.map(
        (r: {
          id: string; grant_id: string | null; staff_id: string; scope: string; action: string;
          resource_type: string | null; resource_id: string | null; outcome: 'allowed' | 'denied';
          denial_reason: string | null; created_at: Date;
        }) => ({
          id: r.id,
          grantId: r.grant_id,
          staffId: r.staff_id,
          scope: r.scope,
          action: r.action,
          resourceType: r.resource_type,
          resourceId: r.resource_id,
          outcome: r.outcome,
          denialReason: r.denial_reason,
          createdAt: r.created_at.toISOString(),
        }),
      );
    });
  }

  /* --------------------------------------------------------------------------- staff side (the gate) */

  /**
   * THE gate every staff data access must pass first. Calls the SECURITY DEFINER function, which logs the attempt
   * whether or not it succeeds. Throws 403 with a fixed message (no org information leaks to a denied caller).
   * Other modules that ever give staff a read path must call this before reading.
   */
  async authorize(
    orgId: string,
    staffId: string,
    scope: SupportScope,
    action: string,
    resource?: { type: string; id?: string },
  ): Promise<{ grantId: string }> {
    const res = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT allowed, grant_id, reason FROM support_access_authorize($1::uuid, $2, $3, $4, $5, $6::uuid)`,
        [orgId, staffId, scope, action, resource?.type ?? null, resource?.id ?? null],
      );
      return rows[0] as { allowed: boolean; grant_id: string | null; reason: string | null };
    });
    if (!res?.allowed || !res.grant_id) {
      throw new ForbiddenException('The customer has not granted this access, or the grant has expired or been revoked');
    }
    return { grantId: res.grant_id };
  }

  /** Staff read of the customer's audit-log summary (scope audit_log_read). Metadata columns only. */
  async readAuditLog(staffId: string, orgId: string, limit: number): Promise<StaffAuditLogEntry[]> {
    await this.authorize(orgId, staffId, 'audit_log_read', 'read_audit_log', { type: 'audit_log' });
    return this.db.withoutTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT id, action, actor_type, resource_type, resource_id, created_at
           FROM support_read_audit_log($1::uuid, $2, $3::int)`,
        [orgId, staffId, limit],
      );
      return rows.map(
        (r: { id: string; action: string; actor_type: string; resource_type: string | null; resource_id: string | null; created_at: Date }) => ({
          id: r.id,
          action: r.action,
          actorType: r.actor_type,
          resourceType: r.resource_type,
          resourceId: r.resource_id,
          createdAt: r.created_at.toISOString(),
        }),
      );
    });
  }
}
