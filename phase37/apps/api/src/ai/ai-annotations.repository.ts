import { Injectable } from '@nestjs/common';
import { AI_LABEL } from '@audit/shared';
import type {
  AiAnnotationDto,
  AiAnnotationKind,
  AiAnnotationSection,
  AiConfidence,
  AiEvidenceRef,
  AiRunState,
  AiTriageSuggestion,
  AuditNarrativeFacts,
} from '@audit/shared';
import type { PoolClient } from 'pg';
import { AI_EXCLUDED_MODULES } from './ai.constants';
import type { ValidatedAnnotation } from './ai.types';

// All SQL here is parameterised. The ONLY tables written are ai_annotations, ai_feedback and ai_triage_runs
// (ai-immutability.spec.ts scans this folder to keep it that way). findings, audit_findings, check_results and
// score_summaries are only ever read.

export interface AnnotationMeta {
  model: string;
  promptVersion: string;
  policyTier: string;
  inputHash: string;
  createdBy: string | null;
}

interface AnnotationRow {
  id: string;
  audit_id: string;
  finding_id: string | null;
  kind: AiAnnotationKind;
  summary: string;
  detail: { sections?: AiAnnotationSection[] } | null;
  suggestion: AiTriageSuggestion | null;
  evidence: AiEvidenceRef[];
  confidence: AiConfidence;
  model: string;
  prompt_version: string;
  related_finding_ids: string[];
  group_key: string | null;
  created_at: Date;
  my_rating: 'up' | 'down' | null;
}

const SELECT_COLS = `a.id, a.audit_id, a.finding_id, a.kind, a.summary, a.detail, a.suggestion, a.evidence, a.confidence,
       a.model, a.prompt_version, a.related_finding_ids, a.group_key, a.created_at,
       (SELECT fb.rating FROM ai_feedback fb
         WHERE fb.annotation_id = a.id AND fb.user_id = $2 AND fb.org_id = a.org_id
         ORDER BY fb.id DESC LIMIT 1) AS my_rating`;

export function toDto(r: AnnotationRow): AiAnnotationDto {
  return {
    id: r.id,
    findingId: r.finding_id,
    auditId: r.audit_id,
    kind: r.kind,
    label: AI_LABEL,
    summary: r.summary,
    sections: Array.isArray(r.detail?.sections) ? r.detail.sections : [],
    evidence: r.evidence,
    confidence: r.confidence,
    suggestion: r.suggestion,
    triageSuggestion: r.suggestion,
    relatedFindingIds: r.related_finding_ids,
    groupKey: r.group_key,
    model: r.model,
    promptVersion: r.prompt_version,
    createdAt: r.created_at.toISOString(),
    myFeedback: r.my_rating,
  };
}

@Injectable()
export class AiAnnotationsRepository {
  /** Returns the new id, or null if the same input was already annotated (idempotent retry). */
  async insert(
    client: PoolClient,
    orgId: string,
    auditId: string,
    a: ValidatedAnnotation,
    meta: AnnotationMeta,
  ): Promise<string | null> {
    const detail = { sections: a.sections, injectionFlags: a.injectionFlags };
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO ai_annotations
         (org_id, audit_id, finding_id, kind, summary, detail, suggestion, evidence, confidence, model,
          prompt_version, policy_tier, input_hash, related_finding_ids, group_key, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9, $10, $11, $12, $13, $14::uuid[], $15, $16)
       ON CONFLICT ON CONSTRAINT ai_annotations_dedupe DO NOTHING
       RETURNING id`,
      [
        orgId,
        auditId,
        a.findingId,
        a.kind,
        a.summary,
        JSON.stringify(detail),
        a.suggestion,
        JSON.stringify(a.evidence),
        a.confidence,
        meta.model.slice(0, 200),
        meta.promptVersion,
        meta.policyTier,
        meta.inputHash,
        a.relatedFindingIds,
        a.groupKey,
        meta.createdBy,
      ],
    );
    return rows[0]?.id ?? null;
  }

  /** True if this exact input was already annotated (skip the model call: it would only be discarded). */
  async hasInput(
    client: PoolClient,
    args: { auditId: string; findingId: string | null; kind: AiAnnotationKind; promptVersion: string; inputHash: string },
  ): Promise<boolean> {
    const { rows } = await client.query(
      `SELECT 1 FROM ai_annotations
        WHERE audit_id = $1 AND finding_id IS NOT DISTINCT FROM $2 AND kind = $3
          AND prompt_version = $4 AND input_hash = $5 LIMIT 1`,
      [args.auditId, args.findingId, args.kind, args.promptVersion, args.inputHash],
    );
    return rows.length > 0;
  }

  /** On-demand explanations created by this user in the last hour (simple abuse and cost brake). */
  async countRecentByUser(client: PoolClient, userId: string): Promise<number> {
    const { rows } = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ai_annotations
        WHERE created_by = $1 AND created_at > now() - interval '1 hour'`,
      [userId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** All open, model-eligible findings of an audit, most severe first (correlation and narrative input). */
  async eligibleOpenIds(client: PoolClient, auditId: string, limit: number): Promise<string[]> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT f.id
         FROM finding_occurrences o JOIN findings f ON f.id = o.finding_id
        WHERE o.audit_id = $1 AND f.status IN ('open', 'reopened') AND NOT (f.module_id = ANY($3::text[]))
        ORDER BY CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,
                 f.id
        LIMIT $2`,
      [auditId, limit, [...AI_EXCLUDED_MODULES]],
    );
    return rows.map((r) => r.id);
  }

  /** Newest annotation per kind (and per group for correlations) for one finding. */
  async listForFinding(client: PoolClient, findingId: string, userId: string): Promise<AiAnnotationDto[]> {
    const { rows } = await client.query<AnnotationRow>(
      `SELECT DISTINCT ON (a.kind) ${SELECT_COLS}
         FROM ai_annotations a
        WHERE a.finding_id = $1
        ORDER BY a.kind, a.created_at DESC, a.id DESC`,
      [findingId, userId],
    );
    return rows.map(toDto);
  }

  async latestNarrative(client: PoolClient, auditId: string, userId: string): Promise<AiAnnotationDto | null> {
    const { rows } = await client.query<AnnotationRow>(
      `SELECT ${SELECT_COLS}
         FROM ai_annotations a
        WHERE a.audit_id = $1 AND a.kind = 'narrative'
        ORDER BY a.created_at DESC, a.id DESC LIMIT 1`,
      [auditId, userId],
    );
    return rows[0] ? toDto(rows[0]) : null;
  }

  /** `findingId` (optional) additionally requires the annotation to belong to that finding. */
  async getById(client: PoolClient, id: string, findingId?: string): Promise<{ id: string } | null> {
    const { rows } = findingId
      ? await client.query<{ id: string }>('SELECT id FROM ai_annotations WHERE id = $1 AND finding_id = $2', [id, findingId])
      : await client.query<{ id: string }>('SELECT id FROM ai_annotations WHERE id = $1', [id]);
    return rows[0] ?? null;
  }

  async insertFeedback(
    client: PoolClient,
    args: { orgId: string; annotationId: string; userId: string; rating: 'up' | 'down'; reason: string | null; comment: string | null },
  ): Promise<void> {
    await client.query(
      `INSERT INTO ai_feedback (org_id, annotation_id, user_id, rating, reason, comment)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [args.orgId, args.annotationId, args.userId, args.rating, args.reason, args.comment],
    );
  }

  // ------------------------------------------------------------- run events
  async insertRun(
    client: PoolClient,
    args: { orgId: string; auditId: string; state: AiRunState; reasonCode: string | null; counts?: Record<string, number> },
  ): Promise<void> {
    await client.query(
      `INSERT INTO ai_triage_runs (org_id, audit_id, state, reason_code, counts) VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [args.orgId, args.auditId, args.state, args.reasonCode, JSON.stringify(args.counts ?? {})],
    );
  }

  async latestRun(
    client: PoolClient,
    auditId: string,
  ): Promise<{ state: AiRunState; reasonCode: string | null; counts: Record<string, number> } | null> {
    const { rows } = await client.query<{ state: AiRunState; reason_code: string | null; counts: Record<string, number> }>(
      `SELECT state, reason_code, counts FROM ai_triage_runs WHERE audit_id = $1 ORDER BY id DESC LIMIT 1`,
      [auditId],
    );
    return rows[0] ? { state: rows[0].state, reasonCode: rows[0].reason_code, counts: rows[0].counts } : null;
  }

  async countByKind(client: PoolClient, auditId: string): Promise<Record<string, number>> {
    const { rows } = await client.query<{ kind: string; n: string }>(
      `SELECT kind, count(*)::text AS n FROM ai_annotations WHERE audit_id = $1 GROUP BY kind`,
      [auditId],
    );
    return Object.fromEntries(rows.map((r) => [r.kind, Number(r.n)]));
  }

  // --------------------------------------------------- read-only engine facts
  async findingSubject(client: PoolClient, findingId: string): Promise<{ id: string; moduleId: string; lastAuditId: string | null } | null> {
    const { rows } = await client.query<{ id: string; module_id: string; last_seen_audit_id: string | null }>(
      'SELECT id, module_id, last_seen_audit_id FROM findings WHERE id = $1',
      [findingId],
    );
    return rows[0] ? { id: rows[0].id, moduleId: rows[0].module_id, lastAuditId: rows[0].last_seen_audit_id } : null;
  }

  async auditStatus(client: PoolClient, auditId: string): Promise<string | null> {
    const { rows } = await client.query<{ status: string }>('SELECT status FROM audits WHERE id = $1', [auditId]);
    return rows[0]?.status ?? null;
  }

  /**
   * Open findings seen in this audit, most severe first, excluding modules that never go to a model.
   * `excluded` counts what was left out so the UI can say so.
   */
  async planCandidates(
    client: PoolClient,
    auditId: string,
    triagePromptVersion: string,
    limit: number,
  ): Promise<{ ids: string[]; totalOpen: number; excluded: number; alreadyAnnotated: number }> {
    const { rows } = await client.query<{ id: string; module_id: string; annotated: boolean }>(
      `SELECT f.id, f.module_id,
              EXISTS (SELECT 1 FROM ai_annotations a
                       WHERE a.finding_id = f.id AND a.kind = 'triage' AND a.prompt_version = $2
                         AND a.audit_id = o.audit_id) AS annotated
         FROM finding_occurrences o
         JOIN findings f ON f.id = o.finding_id
        WHERE o.audit_id = $1 AND f.status IN ('open', 'reopened')
        ORDER BY CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,
                 f.id
        LIMIT 5000`,
      [auditId, triagePromptVersion],
    );
    const excl = new Set<string>(AI_EXCLUDED_MODULES);
    const eligible = rows.filter((r) => !excl.has(r.module_id));
    const todo = eligible.filter((r) => !r.annotated);
    return {
      ids: todo.slice(0, limit).map((r) => r.id),
      totalOpen: rows.length,
      excluded: rows.length - eligible.length,
      alreadyAnnotated: eligible.length - todo.length,
    };
  }

  /** Deterministic counts for the narrative facts block (what the engine produced, not the model). */
  async narrativeFacts(client: PoolClient, auditId: string): Promise<AuditNarrativeFacts | null> {
    const status = await this.auditStatus(client, auditId);
    if (status === null) return null;
    const { rows } = await client.query<{ severity: string; n: string }>(
      `SELECT f.severity, count(*)::text AS n
         FROM finding_occurrences o JOIN findings f ON f.id = o.finding_id
        WHERE o.audit_id = $1 AND f.status IN ('open', 'reopened')
        GROUP BY f.severity`,
      [auditId],
    );
    const by = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    for (const r of rows) if (r.severity in by) by[r.severity as keyof typeof by] = Number(r.n);
    return {
      auditStatus: status,
      openFindingsBySeverity: by,
      totalOpenFindings: Object.values(by).reduce((a, b) => a + b, 0),
    };
  }
}
