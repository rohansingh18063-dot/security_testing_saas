import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CHECKLIST_KEYS,
  EVIDENCE_CHECKLIST,
  LEGAL_REVIEW_WORDING,
  MAX_BUSINESS_RULES_CHARS,
  MAX_EVIDENCE_PER_SLOT,
  evidenceStatus,
  type AdvisoryEvidenceRef,
  type AdvisoryOverviewDto,
  type EvidenceCreateRequest,
  type EvidenceItemDto,
  type HypothesisDto,
  type HypothesisReviewRequest,
} from '@audit/shared';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { aiAssistEnabled } from './advisory-flags';
import { SECRET_REJECTION_MESSAGE, containsLikelySecret } from './advisory-text-guard';

interface EvidenceRow {
  id: string;
  project_id: string;
  module_id: '17' | '18';
  item_key: string;
  kind: 'link' | 'file' | 'attestation';
  title: string;
  note: string | null;
  link_url: string | null;
  attestation_text: string | null;
  owner_label: string;
  evidence_date: string;
  expires_at: string;
  created_at: Date | string;
  revoked_at: Date | string | null;
}

interface HypothesisRow {
  id: string;
  audit_id: string;
  title: string;
  description: string;
  category: HypothesisDto['category'];
  evidence: AdvisoryEvidenceRef[];
  confidence: 'low' | 'medium';
  origin: 'deterministic' | 'ai_generated';
  review_status: HypothesisDto['reviewStatus'];
  reviewed_at: Date | string | null;
  review_note: string | null;
  created_at: Date | string;
}

// Dates are formatted in SQL so a JS Date never shifts a calendar day with the server's time zone.
const EVIDENCE_COLUMNS = `id, project_id, module_id, item_key, kind, title, note, link_url, attestation_text, owner_label,
       to_char(evidence_date, 'YYYY-MM-DD') AS evidence_date, to_char(expires_at, 'YYYY-MM-DD') AS expires_at,
       created_at, revoked_at`;
const HYPOTHESIS_COLUMNS = `id, audit_id, title, description, category, evidence, confidence, origin, review_status,
       reviewed_at, review_note, created_at`;

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const todayUtc = (nowMs: number = Date.now()): string => new Date(nowMs).toISOString().slice(0, 10);

export function toEvidenceDto(r: EvidenceRow, nowMs: number = Date.now()): EvidenceItemDto {
  const revokedAt = r.revoked_at === null ? null : iso(r.revoked_at);
  return {
    id: r.id,
    projectId: r.project_id,
    moduleId: r.module_id,
    itemKey: r.item_key,
    kind: r.kind,
    title: r.title,
    note: r.note,
    linkUrl: r.link_url,
    attestationText: r.attestation_text,
    ownerLabel: r.owner_label,
    evidenceDate: r.evidence_date,
    expiresAt: r.expires_at,
    createdAt: iso(r.created_at),
    revokedAt,
    status: evidenceStatus({ expiresAt: r.expires_at, revokedAt }, todayUtc(nowMs)),
    unverified: true,
  };
}

export function toHypothesisDto(r: HypothesisRow): HypothesisDto {
  return {
    id: r.id,
    auditId: r.audit_id,
    title: r.title,
    description: r.description,
    category: r.category,
    evidence: r.evidence,
    classification: 'hypothesis',
    confidence: r.confidence,
    origin: r.origin,
    // The label is derived from origin, never stored as free text.
    label: r.origin === 'ai_generated' ? 'AI-generated' : null,
    needsHumanReview: true,
    reviewStatus: r.review_status,
    reviewedAt: r.reviewed_at === null ? null : iso(r.reviewed_at),
    reviewNote: r.review_note,
    createdAt: iso(r.created_at),
  };
}

/**
 * Public (session) side of the advisory modules: evidence checklist, business-rules input, hypothesis review and the
 * overview page data. Tenant data only through withTenant (RLS); every value is a bound parameter; the actor always
 * comes from the session. Evidence and rules text never go into audit_log (ids and counts only).
 */
@Injectable()
export class AdvisoryService {
  constructor(private readonly db: DbService) {}

  async overview(user: AuthUser, projectId: string): Promise<AdvisoryOverviewDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      await this.assertProject(client, projectId);
      const ev = await client.query<EvidenceRow>(
        `SELECT ${EVIDENCE_COLUMNS} FROM advisory_evidence_items
          WHERE project_id = $1::uuid ORDER BY created_at DESC, id LIMIT 500`,
        [projectId],
      );
      const items = ev.rows.map((r) => toEvidenceDto(r));
      const rules = await client.query<{ version: number; rules_text: string; created_at: Date | string }>(
        `SELECT version, rules_text, created_at FROM advisory_business_rules
          WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 1`,
        [projectId],
      );
      // Latest audit of this project that has any advisory output.
      const latest = await client.query<{ audit_id: string }>(
        `SELECT audit_id FROM (
            SELECT audit_id, created_at FROM advisory_hypotheses WHERE project_id = $1::uuid
            UNION ALL
            SELECT audit_id, created_at FROM advisory_signals WHERE project_id = $1::uuid) x
          ORDER BY created_at DESC LIMIT 1`,
        [projectId],
      );
      const auditId = latest.rows[0]?.audit_id ?? null;
      let hypotheses: HypothesisDto[] = [];
      let privacySignals: AdvisoryOverviewDto['privacySignals'] = [];
      if (auditId) {
        const h = await client.query<HypothesisRow>(
          `SELECT ${HYPOTHESIS_COLUMNS} FROM advisory_hypotheses WHERE audit_id = $1::uuid ORDER BY created_at, id LIMIT 200`,
          [auditId],
        );
        hypotheses = h.rows.map(toHypothesisDto);
        const s = await client.query<{ category: string; signal_kind: string; detail: string | null; file: string; start_line: number; end_line: number; snippet_hash: string }>(
          `SELECT category, signal_kind, detail, file, start_line, end_line, snippet_hash
             FROM advisory_signals WHERE audit_id = $1::uuid AND module_id = '18'
            ORDER BY category, file, start_line LIMIT 500`,
          [auditId],
        );
        privacySignals = s.rows.map((r) => ({
          category: r.category,
          kind: r.signal_kind,
          detail: r.detail,
          evidence: { file: r.file, startLine: r.start_line, endLine: r.end_line, snippetHash: r.snippet_hash },
        }));
      }
      const checklist = EVIDENCE_CHECKLIST.map((slot) => {
        const mine = items.filter((i) => i.itemKey === slot.itemKey);
        const valid = mine.some((i) => i.status === 'valid');
        const stale = mine.some((i) => i.status === 'expired');
        return { ...slot, items: mine, slotStatus: valid ? ('evidence_current' as const) : stale ? ('evidence_expired' as const) : ('no_evidence' as const) };
      });
      const r = rules.rows[0];
      return {
        projectId,
        disclaimers: {
          backup: LEGAL_REVIEW_WORDING.backupDisclaimer,
          privacy: LEGAL_REVIEW_WORDING.privacyDisclaimer,
          inventory: LEGAL_REVIEW_WORDING.inventoryDisclaimer,
          attestation: LEGAL_REVIEW_WORDING.attestationDisclaimer,
          hypothesis: LEGAL_REVIEW_WORDING.hypothesisDisclaimer,
        },
        checklist,
        businessRules: r ? { version: r.version, rulesText: r.rules_text, createdAt: iso(r.created_at) } : null,
        latestAuditId: auditId,
        hypotheses,
        privacySignals,
        featureFlags: { aiAssistEnabled: aiAssistEnabled() },
      };
    });
  }

  async createEvidence(user: AuthUser, body: EvidenceCreateRequest): Promise<EvidenceItemDto> {
    for (const t of [body.title, body.note, body.attestationText, body.ownerLabel]) {
      if (t !== undefined && containsLikelySecret(t)) throw new BadRequestException(SECRET_REJECTION_MESSAGE);
    }
    if (body.linkUrl !== undefined && /[?#].*(token|key|secret|password|sig)=/i.test(body.linkUrl)) {
      // Signed/credentialed links leak access to anyone who reads the page.
      throw new BadRequestException('This link seems to include an access token. Use a link that needs a normal sign-in.');
    }
    const slot = CHECKLIST_KEYS[body.itemKey];
    if (!slot) throw new BadRequestException('Unknown checklist item');
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      await this.assertProject(client, body.projectId);
      const n = await client.query<{ n: number | string }>(
        `SELECT count(*)::int AS n FROM advisory_evidence_items
          WHERE project_id = $1::uuid AND item_key = $2 AND revoked_at IS NULL`,
        [body.projectId, body.itemKey],
      );
      if (Number(n.rows[0]?.n ?? 0) >= MAX_EVIDENCE_PER_SLOT) {
        throw new ConflictException('This checklist item already has the maximum number of evidence items. Withdraw an old one first.');
      }
      const res = await client.query<EvidenceRow>(
        `INSERT INTO advisory_evidence_items
           (org_id, project_id, module_id, item_key, kind, title, note, link_url, attestation_text,
            owner_label, evidence_date, expires_at, created_by)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12::date, $13::uuid)
         RETURNING ${EVIDENCE_COLUMNS}`,
        [
          user.orgId,
          body.projectId,
          slot.moduleId,
          body.itemKey,
          body.kind,
          body.title,
          body.note ?? null,
          body.linkUrl ?? null,
          body.attestationText ?? null,
          body.ownerLabel,
          body.evidenceDate,
          body.expiresAt,
          user.userId,
        ],
      );
      const row = res.rows[0];
      if (!row) throw new Error('evidence insert returned no row');
      await this.log(client, user, 'advisory.evidence.add', 'advisory_evidence', row.id, { moduleId: slot.moduleId, itemKey: body.itemKey, kind: body.kind });
      return toEvidenceDto(row);
    });
  }

  /** Withdraws evidence (row is kept; it simply stops counting). */
  async revokeEvidence(user: AuthUser, id: string): Promise<EvidenceItemDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<EvidenceRow>(
        `UPDATE advisory_evidence_items SET revoked_at = now(), revoked_by = $2::uuid
          WHERE id = $1::uuid AND revoked_at IS NULL RETURNING ${EVIDENCE_COLUMNS}`,
        [id, user.userId],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundException('Evidence not found or already withdrawn');
      await this.log(client, user, 'advisory.evidence.revoke', 'advisory_evidence', id, { moduleId: row.module_id, itemKey: row.item_key });
      return toEvidenceDto(row);
    });
  }

  /** Optional module 14 input. Each save is a new version; older versions stay. */
  async saveBusinessRules(user: AuthUser, projectId: string, rulesText: string): Promise<{ version: number }> {
    const text = rulesText.trim();
    if (text.length === 0 || text.length > MAX_BUSINESS_RULES_CHARS) throw new BadRequestException('Business rules must be between 1 and 20000 characters');
    if (containsLikelySecret(text)) throw new BadRequestException(SECRET_REJECTION_MESSAGE);
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      await this.assertProject(client, projectId);
      try {
        const res = await client.query<{ version: number }>(
          `INSERT INTO advisory_business_rules (org_id, project_id, version, rules_text, created_by)
           SELECT $1::uuid, $2::uuid, coalesce(max(version), 0) + 1, $3, $4::uuid
             FROM advisory_business_rules WHERE project_id = $2::uuid
           RETURNING version`,
          [user.orgId, projectId, text, user.userId],
        );
        const v = res.rows[0]?.version;
        if (v === undefined) throw new Error('rules insert returned no row');
        await this.log(client, user, 'advisory.rules.save', 'project', projectId, { version: v, chars: text.length });
        return { version: v };
      } catch (e) {
        // Two simultaneous saves produce the same next version: the second one retries from the UI.
        if ((e as { code?: string }).code === '23505') throw new ConflictException('Business rules were saved at the same time. Try again.');
        throw e;
      }
    });
  }

  /** A person records a decision on a hypothesis. It does NOT touch any finding, severity or check outcome directly. */
  async reviewHypothesis(user: AuthUser, id: string, body: HypothesisReviewRequest): Promise<HypothesisDto> {
    if (body.note !== undefined && containsLikelySecret(body.note)) throw new BadRequestException(SECRET_REJECTION_MESSAGE);
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<HypothesisRow>(
        `UPDATE advisory_hypotheses
            SET review_status = $2, reviewed_by = $3::uuid, reviewed_at = now(), review_note = $4
          WHERE id = $1::uuid RETURNING ${HYPOTHESIS_COLUMNS}`,
        [id, body.decision, user.userId, body.note ?? null],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundException('Hypothesis not found');
      await this.log(client, user, 'advisory.hypothesis.review', 'advisory_hypothesis', id, { decision: body.decision });
      return toHypothesisDto(row);
    });
  }

  private async assertProject(client: PoolClient, projectId: string): Promise<void> {
    // RLS hides other orgs' projects, so a foreign id is a 404 (no existence oracle).
    const p = await client.query('SELECT 1 FROM projects WHERE id = $1::uuid', [projectId]);
    if (p.rowCount === 0) throw new NotFoundException('Project not found');
  }

  private async log(client: PoolClient, user: AuthUser, action: string, resourceType: string, id: string, metadata: Record<string, unknown>): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6::jsonb)`,
      [user.orgId, user.userId, action, resourceType, id, JSON.stringify(metadata)],
    );
  }
}
