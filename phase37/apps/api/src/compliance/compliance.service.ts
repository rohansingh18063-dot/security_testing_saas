import { BadRequestException, Injectable } from '@nestjs/common';
import { COMPLIANCE_CATALOGUE, COMPLIANCE_CATALOGUE_VERSION, findControl } from '@audit/shared';
import type { ComplianceEvidenceDto, CreateEvidenceRequest, GapAssessment } from '@audit/shared';
import { DbService } from '../db/db.service';
import { generateGapAssessment } from './gap-assessment';

type EvidenceRow = {
  id: string;
  control_id: string;
  kind: ComplianceEvidenceDto['kind'];
  title: string;
  description: string | null;
  owner: string;
  collected_at: Date;
  valid_until: Date | null;
  location_ref: string;
  supersedes_id: string | null;
  recorded_by: string;
  created_at: Date;
};

const COLS = `id, control_id, kind, title, description, owner, collected_at, valid_until, location_ref,
              supersedes_id, recorded_by, created_at`;

export function toEvidenceDto(r: EvidenceRow): ComplianceEvidenceDto {
  return {
    id: r.id,
    controlId: r.control_id,
    kind: r.kind,
    title: r.title,
    description: r.description,
    owner: r.owner,
    collectedAt: r.collected_at.toISOString(),
    validUntil: r.valid_until ? r.valid_until.toISOString() : null,
    locationRef: r.location_ref,
    supersedesId: r.supersedes_id,
    recordedBy: r.recorded_by,
    createdAt: r.created_at.toISOString(),
  };
}

/**
 * SOC 2 READINESS evidence records for the operator of this product (not customer data, so no tenant context:
 * tables are global, see 0034). Only references to evidence are stored. Nothing here states that any control is
 * effective or that the product is compliant or certified.
 */
@Injectable()
export class ComplianceService {
  constructor(private readonly db: DbService) {}

  catalogue() {
    return { version: COMPLIANCE_CATALOGUE_VERSION, controls: COMPLIANCE_CATALOGUE };
  }

  async addEvidence(staffId: string, req: CreateEvidenceRequest): Promise<ComplianceEvidenceDto> {
    const control = findControl(req.controlId);
    if (!control) throw new BadRequestException('Unknown control id');
    if (!control.kinds.includes(req.kind)) {
      throw new BadRequestException(`Control ${control.id} accepts: ${control.kinds.join(', ')}`);
    }
    return this.db.withoutTenant(async (client) => {
      if (req.supersedesId) {
        const prev = await client.query(`SELECT control_id FROM compliance_evidence WHERE id = $1::uuid`, [req.supersedesId]);
        if (prev.rows.length === 0 || prev.rows[0].control_id !== req.controlId) {
          throw new BadRequestException('supersedesId must be an existing record of the same control');
        }
      }
      const { rows } = await client.query(
        `INSERT INTO compliance_evidence
           (control_id, kind, title, description, owner, collected_at, valid_until, location_ref, supersedes_id, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, $8, $9::uuid, $10)
         RETURNING ${COLS}`,
        [
          req.controlId,
          req.kind,
          req.title,
          req.description ?? null,
          req.owner,
          req.collectedAt,
          req.validUntil ?? null,
          req.locationRef,
          req.supersedesId ?? null,
          staffId,
        ],
      );
      return toEvidenceDto(rows[0] as EvidenceRow);
    });
  }

  async listEvidence(controlId?: string, limit = 200): Promise<ComplianceEvidenceDto[]> {
    if (controlId && !findControl(controlId)) throw new BadRequestException('Unknown control id');
    const n = Math.min(Math.max(Math.trunc(limit) || 200, 1), 500);
    return this.db.withoutTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT ${COLS} FROM compliance_evidence
          WHERE ($1::text IS NULL OR control_id = $1)
          ORDER BY collected_at DESC, created_at DESC
          LIMIT $2`,
        [controlId ?? null, n],
      );
      return (rows as EvidenceRow[]).map(toEvidenceDto);
    });
  }

  /** Generates the gap assessment from ALL evidence rows now on file. Not stored unless saveAssessment is used. */
  async assess(now: Date = new Date()): Promise<GapAssessment> {
    const evidence = await this.listEvidence(undefined, 500);
    return generateGapAssessment(evidence, now);
  }

  /** Stores the generated rows as they are today (append-only), so later edits cannot rewrite history. */
  async saveAssessment(staffId: string, now: Date = new Date()): Promise<{ id: string; assessment: GapAssessment }> {
    const assessment = await this.assess(now);
    const id = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO compliance_assessments (catalogue_version, generated_by, summary, rows)
         VALUES ($1, $2, $3::jsonb, $4::jsonb) RETURNING id`,
        [assessment.catalogueVersion, staffId, JSON.stringify(assessment.summary), JSON.stringify(assessment.rows)],
      );
      return rows[0].id as string;
    });
    return { id, assessment };
  }

  async listAssessments(limit = 20): Promise<{ id: string; catalogueVersion: string; generatedBy: string; createdAt: string; summary: unknown }[]> {
    const n = Math.min(Math.max(Math.trunc(limit) || 20, 1), 100);
    return this.db.withoutTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT id, catalogue_version, generated_by, created_at, summary
           FROM compliance_assessments ORDER BY created_at DESC LIMIT $1`,
        [n],
      );
      return rows.map((r: { id: string; catalogue_version: string; generated_by: string; created_at: Date; summary: unknown }) => ({
        id: r.id,
        catalogueVersion: r.catalogue_version,
        generatedBy: r.generated_by,
        createdAt: r.created_at.toISOString(),
        summary: r.summary,
      }));
    });
  }
}
