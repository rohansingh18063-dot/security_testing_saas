import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { AuditFinishContext, AuditFinishHook } from '../audits/finish-hooks/audit-finish-hook';
import { AuditFinishHooksRegistry } from '../audits/finish-hooks/audit-finish-hooks.registry';
import { MAX_ACTIVE_SUPPRESSIONS_PER_PROJECT } from '@audit/shared';
import { pickSuppression, type ActiveSuppression, type MatchableFinding } from './suppression-matcher';

/** Candidate findings read per audit. A project with more active findings in one audit is far outside the design. */
const MAX_CANDIDATES = 20_000;
const CHUNK = 500;

interface CandidateRow extends MatchableFinding {
  id: string;
  status: string;
}

/**
 * Finish hook, order 15 (after findings promotion = 10, before checks + scores = 20).
 *
 * For the audit that just finished, finds the findings seen in it that are still 'open' or 'reopened' and match an
 * ACTIVE suppression of the same project, and moves them to 'accepted_risk' through the same mechanics as a manual
 * accept: a finding_events row (type 'accept_risk', justification = the suppression's reason, payload carrying the
 * suppression id) is written BEFORE the status UPDATE, in the same transaction, which is what the guard trigger
 * findings_guard_update (migration 0010) requires. There is never an acceptance without a suppression row, and the
 * justification is always the one a person wrote.
 *
 * Rules:
 * - Expired suppressions are skipped (SQL filter on expires_at, evaluated at the transaction start).
 * - accepted_until = the suppression's expires_at, so promotion's expiry step reopens the finding after the
 *   suppression ends. A suppression without expiry (finding scope only) leaves accepted_until NULL.
 * - Only 'open' and 'reopened' are touched: an 'acknowledged' finding is a person's explicit state and a
 *   'false_positive' / 'verified_resolved' one never becomes accepted_risk by rule.
 * - Idempotent: after the first run the findings are accepted_risk and no longer candidates; a retry matches nothing.
 * - Candidate rows are locked (FOR UPDATE) so a concurrent manual action cannot interleave with the update.
 * - Uses ONLY ctx.client; logs counts and ids only, never finding or suppression text.
 */
@Injectable()
export class ApplySuppressionsHook implements AuditFinishHook, OnModuleInit {
  readonly name = 'apply-suppressions';
  readonly order = 15;
  private readonly logger = new Logger(ApplySuppressionsHook.name);

  constructor(private readonly registry: AuditFinishHooksRegistry) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AuditFinishContext): Promise<void> {
    const { client, orgId, auditId, projectId } = ctx;

    const sup = await client.query<ActiveSuppression>(
      `/* supp:load */ SELECT id, scope, fingerprint, rule_id, path_glob, reason, expires_at, created_at
         FROM suppressions
        WHERE project_id = $1::uuid AND org_id = $2::uuid
          AND (expires_at IS NULL OR expires_at > now())
        ORDER BY created_at, id
        LIMIT $3::int`,
      [projectId, orgId, MAX_ACTIVE_SUPPRESSIONS_PER_PROJECT],
    );
    if (sup.rows.length === 0) return;

    const cand = await client.query<CandidateRow>(
      `/* supp:candidates */ SELECT f.id, f.fingerprint, f.rule_id, f.status, o.file_path
         FROM finding_occurrences o JOIN findings f ON f.id = o.finding_id
        WHERE o.audit_id = $1::uuid AND f.project_id = $2::uuid AND f.org_id = $3::uuid
          AND f.status IN ('open', 'reopened')
        ORDER BY f.id
        LIMIT $4::int
        FOR UPDATE OF f`,
      [auditId, projectId, orgId, MAX_CANDIDATES],
    );

    // Group matches by suppression so each gets one batched event insert and one audit_log row.
    const bySuppression = new Map<string, { s: ActiveSuppression; ids: string[]; statuses: string[] }>();
    // A finding can have several occurrences in one audit (several rows): decide once per finding, using the first
    // occurrence (rows are ordered by finding id) that matches, so no finding gets two events.
    const decided = new Set<string>();
    for (const f of cand.rows) {
      if (decided.has(f.id)) continue;
      const s = pickSuppression(f, sup.rows);
      if (!s) continue;
      decided.add(f.id);
      const g = bySuppression.get(s.id) ?? { s, ids: [], statuses: [] };
      g.ids.push(f.id);
      g.statuses.push(f.status);
      bySuppression.set(s.id, g);
    }

    let applied = 0;
    for (const { s, ids, statuses } of bySuppression.values()) {
      const until = s.expires_at ? s.expires_at.toISOString() : null;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const idChunk = ids.slice(i, i + CHUNK);
        await client.query(
          `/* supp:event */ INSERT INTO finding_events (org_id, finding_id, type, actor_user_id, justification, payload)
           SELECT $1::uuid, t.id, 'accept_risk', NULL, $2::text,
                  jsonb_build_object('from', t.status, 'to', 'accepted_risk', 'auto', true,
                                     'suppressionId', $3::text, 'scope', $4::text,
                                     'auditId', $5::text, 'expiresAt', $6::text)
             FROM unnest($7::uuid[], $8::text[]) AS t(id, status)`,
          [orgId, s.reason, s.id, s.scope, auditId, until, idChunk, statuses.slice(i, i + CHUNK)],
        );
        await client.query(
          `/* supp:update */ UPDATE findings
              SET status = 'accepted_risk', accepted_until = $2::timestamptz, updated_at = now()
            WHERE id = ANY($1::uuid[]) AND status IN ('open', 'reopened')`,
          [idChunk, until],
        );
      }
      applied += ids.length;
      // actor_user_id stays NULL: the system applied it; the suppression id names the human decision.
      await client.query(
        `/* supp:log */ INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
         VALUES ($1::uuid, NULL, 'system', 'suppression.applied', 'suppression', $2::uuid, $3::jsonb)`,
        [orgId, s.id, JSON.stringify({ auditId, projectId, findingCount: ids.length })],
      );
    }
    this.logger.log(`suppressions audit=${auditId} active=${sup.rows.length} candidates=${cand.rows.length} applied=${applied}`);
  }
}
