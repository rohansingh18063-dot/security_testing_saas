import { randomBytes } from 'node:crypto';
import { appPool, migratorPool, type Outcome, type SeededOrg } from './db';

/**
 * Helpers for the findings-engine tests (migration 0010: findings, finding_occurrences,
 * finding_events). Kept out of setup/db.ts so the shared seed stays untouched.
 * Column names follow the Sprint 6 contract; if migration 0010 differs, fix them here.
 */

export interface SeededFinding {
  findingId: string;
  fingerprint: string;
  occurrenceId: string;
  eventId: string;
}

const INSERT_FINDING = `
  insert into findings (org_id, project_id, fingerprint, module_id, rule_id, title, severity, severity_basis,
                        confidence, first_seen_audit_id, last_seen_audit_id, first_detected_at, last_detected_at)
  values ($1, $2, $3, '06', 'iso-rule', 'iso finding', 'high', '{}'::jsonb,
          'likely', $4, $4, now(), now())
  returning id`;

export const freshFingerprint = (): string => randomBytes(32).toString('hex');

/**
 * Commits one finding + occurrence + 'detected' event for the org, as audit_migrator
 * (FORCE RLS still applies to the owner, so the tenant GUCs are set like the app does).
 * The occurrence points at the org's seeded audit_findings row and audit.
 */
export async function seedFinding(org: SeededOrg, opts: { justificationEvent?: boolean } = {}): Promise<SeededFinding> {
  const client = await migratorPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [
      org.orgId,
      org.userId,
    ]);
    const fingerprint = freshFingerprint();
    const f = await client.query(INSERT_FINDING, [org.orgId, org.projectId, fingerprint, org.auditId]);
    const findingId = f.rows[0].id as string;
    const occ = await client.query(
      `insert into finding_occurrences (org_id, finding_id, audit_id, audit_finding_id, file_path, line, detected_at)
       values ($1, $2, $3, $4, 'src/iso.env', 1, now()) returning id`,
      [org.orgId, findingId, org.auditId, org.findingId],
    );
    const ev = await client.query(
      `insert into finding_events (org_id, finding_id, type, actor_user_id, justification, payload)
       values ($1, $2, $3, $4, $5, '{}'::jsonb) returning id`,
      [
        org.orgId,
        findingId,
        opts.justificationEvent ? 'accept_risk' : 'detected',
        org.userId,
        opts.justificationEvent ? 'iso: justification recorded in an EARLIER transaction' : null,
      ],
    );
    await client.query('COMMIT');
    return { findingId, fingerprint, occurrenceId: occ.rows[0].id as string, eventId: String(ev.rows[0].id) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export type Q = (sql: string, params?: unknown[]) => Promise<Outcome>;

/**
 * One transaction as audit_app with the tenant GUCs set, ALWAYS rolled back.
 * Every statement gets its own SAVEPOINT so a rejected statement (guard trigger, RLS, privilege)
 * does not abort the transaction and the test can keep going in the same transaction,
 * which the "same transaction" evidence rules need.
 */
export async function inTenantTx<T>(orgId: string, userId: string, fn: (q: Q) => Promise<T>): Promise<T> {
  const client = await appPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [orgId, userId]);
    let n = 0;
    const q: Q = async (sql, params = []) => {
      const sp = `sp_${n++}`;
      await client.query(`SAVEPOINT ${sp}`);
      try {
        const res = await client.query(sql, params);
        await client.query(`RELEASE SAVEPOINT ${sp}`);
        return { rows: res.rows, rowCount: res.rowCount ?? 0 };
      } catch (e) {
        await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        const err = e as { code?: string; message: string };
        return { rows: [], rowCount: 0, error: { code: err.code, message: err.message } };
      }
    };
    return await fn(q);
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

/** Inserts an 'open' finding for the org as audit_app inside an open tenant transaction. Returns its id. */
export async function newFinding(q: Q, org: SeededOrg, fingerprint: string = freshFingerprint()): Promise<string> {
  const out = await q(INSERT_FINDING, [org.orgId, org.projectId, fingerprint, org.auditId]);
  if (out.error) throw new Error(`test setup: finding insert failed: ${out.error.message}`);
  return out.rows[0].id as string;
}

/** Appends a finding_events row. `justification` null = none. */
export function addEvent(
  q: Q,
  org: SeededOrg,
  findingId: string,
  type: string,
  justification: string | null,
  payload: Record<string, unknown> = {},
): Promise<Outcome> {
  return q(
    `insert into finding_events (org_id, finding_id, type, actor_user_id, justification, payload)
     values ($1, $2, $3, $4, $5, $6::jsonb)`,
    [org.orgId, findingId, type, org.userId, justification, JSON.stringify(payload)],
  );
}

export function setStatus(q: Q, findingId: string, status: string): Promise<Outcome> {
  return q('update findings set status = $2 where id = $1', [findingId, status]);
}
