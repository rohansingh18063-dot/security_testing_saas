import { BadRequestException, ConflictException, HttpException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { AdvisoryIngestRequestSchema, type AdvisoryIngestRequest, type HypothesisInput } from '@audit/shared';
import type { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { SYSTEM_USER_ID } from '../ingest/ingest.service';

import { AdvisoryAiAssistService } from './advisory-ai-assist.service';
import { hypothesisDedupeKey } from './hypothesis-key';

const CHUNK = 500;


/**
 * Worker -> API ingest of static advisory signals (modules 17, 18) and deterministic hypotheses (module 14).
 * Privacy rule: never log or echo file paths, details or zod messages; ids and counts only.
 * Idempotent: unique keys + DO NOTHING, so a retried POST inserts nothing new.
 */
@Injectable()
export class AdvisoryInternalService {
  private readonly logger = new Logger(AdvisoryInternalService.name);

  constructor(
    private readonly db: DbService,
    private readonly ai: AdvisoryAiAssistService,
  ) {}

  async ingest(orgId: string, auditId: string, rawBody: unknown): Promise<{ signalsInserted: number; hypothesesInserted: number }> {
    const parsed = AdvisoryIngestRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.code}`).join('; ');
      throw new BadRequestException(`Invalid request: ${details}`);
    }
    const body: AdvisoryIngestRequest = parsed.data;
    try {
      const out = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
        const projectId = await this.lockRunningModule(client, orgId, auditId, body.moduleId);
        let signalsInserted = 0;
        for (let i = 0; i < body.signals.length; i += CHUNK) {
          signalsInserted += await this.insertSignals(client, orgId, auditId, projectId, body.moduleId, body.signals.slice(i, i + CHUNK));
        }
        let hypothesesInserted = 0;
        for (const h of body.hypotheses) hypothesesInserted += await this.insertHypothesis(client, orgId, auditId, projectId, h);
        return { signalsInserted, hypothesesInserted, projectId };
      });
      // Optional AI step AFTER the transaction commits (never hold a DB transaction across an LLM call). The module
      // is still 'running', so these rows exist before the audit finishes. Never throws; no-op unless the flag is on.
      if (body.moduleId === '14') await this.ai.assist(orgId, auditId, out.projectId, body.signals);
      this.logger.log(`advisory ingested audit=${auditId} module=${body.moduleId} signals=${out.signalsInserted} hypotheses=${out.hypothesesInserted}`);
      return { signalsInserted: out.signalsInserted, hypothesesInserted: out.hypothesesInserted };
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.error(`advisory insert failed audit=${auditId} code=${(err as { code?: string }).code ?? 'unknown'}`);
      throw new InternalServerErrorException('Could not store advisory results');
    }
  }

  private async insertSignals(
    client: PoolClient,
    orgId: string,
    auditId: string,
    projectId: string,
    moduleId: string,
    rows: AdvisoryIngestRequest['signals'],
  ): Promise<number> {
    if (rows.length === 0) return 0;
    const res = await client.query(
      `INSERT INTO advisory_signals (org_id, audit_id, project_id, module_id, signal_kind, category, file, start_line, end_line, snippet_hash, detail)
       SELECT $1::uuid, $2::uuid, $3::uuid, $4, t.kind, t.category, t.file, t.s, t.e, t.h, t.detail
         FROM unnest($5::text[], $6::text[], $7::text[], $8::int[], $9::int[], $10::text[], $11::text[])
              AS t(kind, category, file, s, e, h, detail)
       ON CONFLICT (audit_id, module_id, signal_kind, file, start_line) DO NOTHING`,
      [
        orgId,
        auditId,
        projectId,
        moduleId,
        rows.map((r) => r.kind),
        rows.map((r) => r.category),
        rows.map((r) => r.evidence.file),
        rows.map((r) => r.evidence.startLine),
        rows.map((r) => r.evidence.endLine),
        rows.map((r) => r.evidence.snippetHash),
        rows.map((r) => r.detail ?? null),
      ],
    );
    return res.rowCount ?? 0;
  }

  /** needs_human_review, classification and review state take their DB defaults: the caller cannot set them. */
  private async insertHypothesis(client: PoolClient, orgId: string, auditId: string, projectId: string, h: HypothesisInput): Promise<number> {
    const res = await client.query(
      `INSERT INTO advisory_hypotheses
         (org_id, audit_id, project_id, dedupe_key, title, description, category, evidence, confidence, origin, model, prompt_version)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)
       ON CONFLICT (audit_id, dedupe_key) DO NOTHING`,
      [orgId, auditId, projectId, hypothesisDedupeKey(h), h.title, h.description, h.category, JSON.stringify(h.evidence), h.confidence, h.origin, h.model ?? null, h.promptVersion ?? null],
    );
    return res.rowCount ?? 0;
  }

  /** The module must be part of this audit and currently running (same rule as the architecture ingest). Returns the project id. */
  private async lockRunningModule(client: PoolClient, orgId: string, auditId: string, moduleId: string): Promise<string> {
    const audit = await client.query<{ project_id: string }>('SELECT project_id FROM audits WHERE id = $1 AND org_id = $2 FOR SHARE', [auditId, orgId]);
    if (!audit.rows[0]) throw new NotFoundException('Audit not found');
    const mod = await client.query<{ status: string }>(
      'SELECT status FROM audit_modules WHERE audit_id = $1 AND module_id = $2 AND org_id = $3 FOR UPDATE',
      [auditId, moduleId, orgId],
    );
    if (!mod.rows[0]) throw new ConflictException('Module is not part of this audit');
    if (mod.rows[0].status !== 'running') throw new ConflictException(`Module is ${mod.rows[0].status}, not running`);
    return audit.rows[0].project_id;
  }
}
