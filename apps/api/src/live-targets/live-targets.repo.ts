import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { LiveCaps, LiveLeaseStatus, LiveRunKind, LiveStopReason, LiveTargetStatus, OwnershipMethod } from '@audit/shared';

/**
 * All SQL for the live-scan safety layer. Every statement:
 *  - uses bound parameters only;
 *  - runs on a client obtained from DbService.withTenant (RLS GUCs set) AND repeats org_id = $n explicitly,
 *    so a missing GUC or a policy mistake still cannot cross tenants;
 *  - touches only tables from migration 0027 (plus the two SECURITY DEFINER functions defined there).
 */

export interface SettingsRow {
  orgId: string;
  liveOptIn: boolean;
  killActive: boolean;
  killReason: string | null;
  capsOverride: Partial<LiveCaps>;
}

export interface TargetRow {
  id: string;
  orgId: string;
  projectId: string | null;
  scheme: 'https' | 'http';
  host: string;
  port: number;
  status: LiveTargetStatus;
  verificationToken: string;
  verifiedMethod: OwnershipMethod | null;
  verifiedAt: Date | null;
  verificationExpiresAt: Date | null;
  lastAttemptAt: Date | null;
  blockedReason: string | null;
  capsOverride: Partial<LiveCaps>;
  createdAt: Date;
}

export interface LeaseRow {
  id: string;
  orgId: string;
  targetId: string;
  runKind: LiveRunKind;
  status: LiveLeaseStatus;
  caps: LiveCaps;
  pinnedIp: string;
  requestsMade: number;
  stopReason: LiveStopReason | null;
  authorizedAt: Date;
  startedAt: Date | null;
  lastHeartbeatAt: Date | null;
  leaseExpiresAt: Date;
}

export interface AuditInsert {
  orgId: string;
  actorType: 'user' | 'worker' | 'system';
  actorUserId?: string | null;
  action: string;
  targetId?: string | null;
  leaseId?: string | null;
  host?: string | null;
  outcome: 'allowed' | 'refused' | 'info';
  reasonCode?: string | null;
  metadata?: Record<string, unknown>;
}

const TARGET_COLS = `id, org_id, project_id, scheme, host, port, status, verification_token, verified_method,
  verified_at, verification_expires_at, last_attempt_at, blocked_reason, caps_override, created_at`;
const LEASE_COLS = `id, org_id, target_id, run_kind, status, caps, pinned_ip::text AS pinned_ip, requests_made,
  stop_reason, authorized_at, started_at, last_heartbeat_at, lease_expires_at`;

/* eslint-disable @typescript-eslint/no-explicit-any -- pg rows are untyped; mapped explicitly below. */
const mapTarget = (r: any): TargetRow => ({
  id: r.id,
  orgId: r.org_id,
  projectId: r.project_id,
  scheme: r.scheme,
  host: r.host,
  port: r.port,
  status: r.status,
  verificationToken: r.verification_token,
  verifiedMethod: r.verified_method,
  verifiedAt: r.verified_at,
  verificationExpiresAt: r.verification_expires_at,
  lastAttemptAt: r.last_attempt_at,
  blockedReason: r.blocked_reason,
  capsOverride: r.caps_override ?? {},
  createdAt: r.created_at,
});
const mapLease = (r: any): LeaseRow => ({
  id: r.id,
  orgId: r.org_id,
  targetId: r.target_id,
  runKind: r.run_kind,
  status: r.status,
  caps: r.caps,
  pinnedIp: r.pinned_ip,
  requestsMade: Number(r.requests_made), // bigint arrives as string
  stopReason: r.stop_reason,
  authorizedAt: r.authorized_at,
  startedAt: r.started_at,
  lastHeartbeatAt: r.last_heartbeat_at,
  leaseExpiresAt: r.lease_expires_at,
});
/* eslint-enable @typescript-eslint/no-explicit-any */

@Injectable()
export class LiveTargetsRepo {
  // ---------------------------------------------------------------- settings
  async getSettings(c: PoolClient, orgId: string): Promise<SettingsRow | null> {
    const r = await c.query(
      `SELECT org_id, live_opt_in, kill_active, kill_reason, caps_override FROM live_org_settings WHERE org_id = $1`,
      [orgId],
    );
    const row = r.rows[0];
    return row
      ? { orgId: row.org_id, liveOptIn: row.live_opt_in, killActive: row.kill_active, killReason: row.kill_reason, capsOverride: row.caps_override ?? {} }
      : null;
  }

  async ensureSettings(c: PoolClient, orgId: string): Promise<void> {
    await c.query(`INSERT INTO live_org_settings (org_id) VALUES ($1) ON CONFLICT (org_id) DO NOTHING`, [orgId]);
  }

  async setOptIn(c: PoolClient, orgId: string, enabled: boolean, userId: string): Promise<void> {
    await c.query(
      `UPDATE live_org_settings
          SET live_opt_in = $2,
              opt_in_by = CASE WHEN $2 THEN $3::uuid ELSE opt_in_by END,
              opt_in_at = CASE WHEN $2 THEN now() ELSE opt_in_at END,
              updated_at = now()
        WHERE org_id = $1`,
      [orgId, enabled, userId],
    );
  }

  async setOrgKill(c: PoolClient, orgId: string, active: boolean, reason: string | null, userId: string): Promise<void> {
    await c.query(
      `UPDATE live_org_settings
          SET kill_active = $2, kill_reason = $3, kill_changed_by = $4, kill_changed_at = now(), updated_at = now()
        WHERE org_id = $1`,
      [orgId, active, reason, userId],
    );
    await c.query(`INSERT INTO live_kill_events (org_id, active, reason, changed_by) VALUES ($1, $2, $3, $4)`, [
      orgId,
      active,
      reason,
      userId,
    ]);
  }

  async setOrgCaps(c: PoolClient, orgId: string, caps: Partial<LiveCaps>): Promise<void> {
    await c.query(`UPDATE live_org_settings SET caps_override = $2::jsonb, updated_at = now() WHERE org_id = $1`, [
      orgId,
      JSON.stringify(caps),
    ]);
  }

  async hasAck(c: PoolClient, orgId: string, version: string, textSha256: string): Promise<boolean> {
    const r = await c.query(
      `SELECT 1 FROM live_gate_acks WHERE org_id = $1 AND ack_version = $2 AND text_sha256 = $3 LIMIT 1`,
      [orgId, version, textSha256],
    );
    return r.rows.length > 0;
  }

  async insertAck(c: PoolClient, orgId: string, version: string, textSha256: string, userId: string): Promise<void> {
    await c.query(`INSERT INTO live_gate_acks (org_id, ack_version, text_sha256, acked_by) VALUES ($1, $2, $3, $4)`, [
      orgId,
      version,
      textSha256,
      userId,
    ]);
  }

  async getGlobalKill(c: PoolClient): Promise<boolean> {
    const r = await c.query(`SELECT active FROM live_global_kill WHERE id = true`);
    // No row = something is wrong with the migration; treat as KILLED (fail closed).
    return r.rows[0] ? Boolean(r.rows[0].active) : true;
  }

  async setGlobalKill(c: PoolClient, active: boolean, reason: string, actor: string): Promise<void> {
    await c.query(`SELECT live_set_global_kill($1, $2, $3)`, [active, reason, actor]);
  }

  /** Kills non-terminal leases of one org. Passing null kills ALL orgs (global switch only: never from tenant input). */
  async killLeases(c: PoolClient, orgId: string | null, reason: 'kill_switch_global' | 'kill_switch_org'): Promise<number> {
    const r = await c.query(`SELECT live_kill_leases($1::uuid, $2) AS n`, [orgId, reason]);
    return Number(r.rows[0]?.n ?? 0);
  }

  // ----------------------------------------------------------------- targets
  async insertTarget(
    c: PoolClient,
    t: { orgId: string; projectId: string | null; scheme: string; host: string; port: number; token: string; userId: string },
  ): Promise<TargetRow> {
    const r = await c.query(
      `INSERT INTO live_targets (org_id, project_id, scheme, host, port, verification_token, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${TARGET_COLS}`,
      [t.orgId, t.projectId, t.scheme, t.host, t.port, t.token, t.userId],
    );
    return mapTarget(r.rows[0]);
  }

  async getTarget(c: PoolClient, orgId: string, id: string, forUpdate = false): Promise<TargetRow | null> {
    const r = await c.query(
      `SELECT ${TARGET_COLS} FROM live_targets WHERE org_id = $1 AND id = $2 ${forUpdate ? 'FOR UPDATE' : ''}`,
      [orgId, id],
    );
    return r.rows[0] ? mapTarget(r.rows[0]) : null;
  }

  async listTargets(c: PoolClient, orgId: string): Promise<TargetRow[]> {
    const r = await c.query(
      `SELECT ${TARGET_COLS} FROM live_targets WHERE org_id = $1 AND status <> 'revoked' ORDER BY created_at DESC LIMIT 200`,
      [orgId],
    );
    return r.rows.map(mapTarget);
  }

  async markVerified(c: PoolClient, orgId: string, id: string, method: OwnershipMethod, ttlDays: number): Promise<void> {
    await c.query(
      `UPDATE live_targets
          SET status = 'verified', verified_method = $3, verified_at = now(),
              verification_expires_at = now() + make_interval(days => $4::int),
              last_attempt_at = now(), blocked_reason = NULL
        WHERE org_id = $1 AND id = $2 AND status <> 'revoked'`,
      [orgId, id, method, ttlDays],
    );
  }

  async touchAttempt(c: PoolClient, orgId: string, id: string): Promise<void> {
    await c.query(`UPDATE live_targets SET last_attempt_at = now() WHERE org_id = $1 AND id = $2`, [orgId, id]);
  }

  async setTargetStatus(c: PoolClient, orgId: string, id: string, status: LiveTargetStatus, blockedReason: string | null): Promise<void> {
    await c.query(`UPDATE live_targets SET status = $3, blocked_reason = $4 WHERE org_id = $1 AND id = $2`, [
      orgId,
      id,
      status,
      blockedReason,
    ]);
  }

  async setTargetCaps(c: PoolClient, orgId: string, id: string, caps: Partial<LiveCaps>): Promise<void> {
    await c.query(`UPDATE live_targets SET caps_override = $3::jsonb WHERE org_id = $1 AND id = $2`, [
      orgId,
      id,
      JSON.stringify(caps),
    ]);
  }

  // ---------------------------------------------------------- verification log
  async insertAttempt(
    c: PoolClient,
    a: { orgId: string; targetId: string; method: OwnershipMethod; outcome: string; resolvedIps: string[]; userId: string | null },
  ): Promise<void> {
    await c.query(
      `INSERT INTO live_verification_attempts (org_id, target_id, method, outcome, resolved_ips, actor_user_id)
       VALUES ($1, $2, $3, $4, $5::text[], $6)`,
      [a.orgId, a.targetId, a.method, a.outcome, a.resolvedIps.slice(0, 16), a.userId],
    );
  }

  async countAttemptsLastHour(c: PoolClient, orgId: string, targetId: string): Promise<number> {
    const r = await c.query(
      `SELECT count(*)::int AS n FROM live_verification_attempts
        WHERE org_id = $1 AND target_id = $2 AND created_at > now() - interval '1 hour'`,
      [orgId, targetId],
    );
    return r.rows[0].n;
  }

  // ------------------------------------------------------------------- leases
  /** Serialises authorisations per org so two parallel requests cannot both pass the concurrency/frequency checks. */
  async lockOrg(c: PoolClient, orgId: string): Promise<void> {
    await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`live-org:${orgId}`]);
  }

  /** Marks leases whose hard stop or heartbeat deadline has passed as expired, so they stop counting as active. */
  async expireStaleLeases(c: PoolClient, orgId: string, heartbeatDeadlineSeconds: number): Promise<number> {
    const r = await c.query(
      `UPDATE live_run_leases
          SET status = 'expired',
              stop_reason = CASE WHEN lease_expires_at <= now() THEN 'duration_exceeded' ELSE 'heartbeat_lost' END,
              ended_at = now()
        WHERE org_id = $1 AND status IN ('authorized', 'running')
          AND (lease_expires_at <= now()
               OR (status = 'running' AND last_heartbeat_at IS NOT NULL
                   AND last_heartbeat_at < now() - make_interval(secs => $2::int))
               OR (status = 'authorized' AND authorized_at < now() - make_interval(secs => $2::int) * 6))`,
      [orgId, heartbeatDeadlineSeconds],
    );
    return r.rowCount ?? 0;
  }

  async countActiveLeases(c: PoolClient, orgId: string, targetId?: string): Promise<number> {
    const r = await c.query(
      `SELECT count(*)::int AS n FROM live_run_leases
        WHERE org_id = $1 AND status IN ('authorized', 'running') AND ($2::uuid IS NULL OR target_id = $2)`,
      [orgId, targetId ?? null],
    );
    return r.rows[0].n;
  }

  async lastAuthorizedAt(c: PoolClient, orgId: string, targetId: string): Promise<Date | null> {
    const r = await c.query(
      `SELECT max(authorized_at) AS t FROM live_run_leases WHERE org_id = $1 AND target_id = $2`,
      [orgId, targetId],
    );
    return r.rows[0].t ?? null;
  }

  async countRunsLastDay(c: PoolClient, orgId: string, targetId?: string): Promise<number> {
    const r = await c.query(
      `SELECT count(*)::int AS n FROM live_run_leases
        WHERE org_id = $1 AND authorized_at > now() - interval '24 hours' AND ($2::uuid IS NULL OR target_id = $2)`,
      [orgId, targetId ?? null],
    );
    return r.rows[0].n;
  }

  async insertLease(
    c: PoolClient,
    l: { orgId: string; targetId: string; auditId: string | null; runKind: LiveRunKind; caps: LiveCaps; pinnedIp: string; ttlSeconds: number },
  ): Promise<LeaseRow> {
    const r = await c.query(
      `INSERT INTO live_run_leases (org_id, target_id, audit_id, run_kind, caps, pinned_ip, lease_expires_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::inet, now() + make_interval(secs => $7::int))
       RETURNING ${LEASE_COLS}`,
      [l.orgId, l.targetId, l.auditId, l.runKind, JSON.stringify(l.caps), l.pinnedIp, l.ttlSeconds],
    );
    return mapLease(r.rows[0]);
  }

  async getLease(c: PoolClient, orgId: string, id: string, forUpdate = false): Promise<LeaseRow | null> {
    const r = await c.query(
      `SELECT ${LEASE_COLS} FROM live_run_leases WHERE org_id = $1 AND id = $2 ${forUpdate ? 'FOR UPDATE' : ''}`,
      [orgId, id],
    );
    return r.rows[0] ? mapLease(r.rows[0]) : null;
  }

  async heartbeatLease(c: PoolClient, orgId: string, id: string, requestsMade: number): Promise<void> {
    // GREATEST keeps requests_made monotonic (the DB trigger would otherwise reject a lower reported value).
    await c.query(
      `UPDATE live_run_leases
          SET status = 'running', started_at = COALESCE(started_at, now()), last_heartbeat_at = now(),
              requests_made = GREATEST(requests_made, $3::bigint)
        WHERE org_id = $1 AND id = $2 AND status IN ('authorized', 'running')`,
      [orgId, id, requestsMade],
    );
  }

  async endLease(
    c: PoolClient,
    orgId: string,
    id: string,
    status: 'finished' | 'killed' | 'expired' | 'failed',
    reason: LiveStopReason,
    requestsMade: number,
  ): Promise<void> {
    await c.query(
      `UPDATE live_run_leases
          SET status = $3, stop_reason = $4, ended_at = now(), requests_made = GREATEST(requests_made, $5::bigint)
        WHERE org_id = $1 AND id = $2 AND status IN ('authorized', 'running')`,
      [orgId, id, status, reason, requestsMade],
    );
  }

  // -------------------------------------------------------------------- audit
  async insertAudit(c: PoolClient, a: AuditInsert): Promise<void> {
    await c.query(
      `INSERT INTO live_audit (org_id, actor_type, actor_user_id, action, target_id, lease_id, host, outcome, reason_code, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
      [
        a.orgId,
        a.actorType,
        a.actorUserId ?? null,
        a.action,
        a.targetId ?? null,
        a.leaseId ?? null,
        a.host ?? null,
        a.outcome,
        a.reasonCode ?? null,
        JSON.stringify(a.metadata ?? {}),
      ],
    );
  }

  async listAudit(c: PoolClient, orgId: string, limit: number) {
    const r = await c.query(
      `SELECT id, action, outcome, reason_code, host, actor_type, actor_user_id, created_at
         FROM live_audit WHERE org_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [orgId, Math.min(Math.max(limit, 1), 200)],
    );
    return r.rows;
  }
}
