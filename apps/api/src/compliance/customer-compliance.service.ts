import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { COMPLIANCE_CATALOGUE, COMPLIANCE_CATALOGUE_VERSION, ORG_EVIDENCE_LIMITS, findControl } from '@audit/shared';
import type {
  ComplianceEvidenceDto,
  CreateOrgEvidenceRequest,
  OrgControlState,
  OrgEvidenceDto,
  OrgReadinessSummary,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { generateGapAssessment } from './gap-assessment';
import { buildReportCsv, buildReportJson, buildSummary, toControlStates } from './customer-compliance.report';

type Row = {
  id: string;
  control_id: string;
  kind: OrgEvidenceDto['kind'];
  title: string;
  description: string | null;
  collected_at: Date;
  valid_until: Date | null;
  location_ref: string;
  supersedes_id: string | null;
  attestation: 'customer_attested';
  created_at: Date;
};
const COLS = `id, control_id, kind, title, description, collected_at, valid_until, location_ref, supersedes_id, attestation, created_at`;

export function toOrgEvidenceDto(r: Row): OrgEvidenceDto {
  return {
    id: r.id,
    controlId: r.control_id,
    kind: r.kind,
    title: r.title,
    note: r.description,
    link: r.location_ref,
    collectedAt: r.collected_at.toISOString(),
    validUntil: r.valid_until ? r.valid_until.toISOString() : null,
    supersedesId: r.supersedes_id,
    attestation: 'customer_attested',
    createdAt: r.created_at.toISOString(),
  };
}

/**
 * CUSTOMER-side readiness for ONE organisation. Every query runs inside withTenant (RLS on org_compliance_evidence,
 * migration 0037), so other organisations' rows and the operator's global staff evidence are unreachable from here.
 * A control is 'met' only when a current evidence record exists (the shared gap-assessment rules); the customer
 * cannot set a state directly. All evidence is labelled customer-attested. Never states compliance or certification.
 */
@Injectable()
export class CustomerComplianceService {
  constructor(private readonly db: DbService) {}

  catalogue() {
    return { version: COMPLIANCE_CATALOGUE_VERSION, controls: COMPLIANCE_CATALOGUE };
  }

  async listEvidence(user: AuthUser, controlId?: string): Promise<OrgEvidenceDto[]> {
    if (controlId && !findControl(controlId)) throw new BadRequestException('Unknown control id');
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const { rows } = await client.query(
        `SELECT ${COLS} FROM org_compliance_evidence
          WHERE ($1::text IS NULL OR control_id = $1)
          ORDER BY collected_at DESC, created_at DESC LIMIT ${ORG_EVIDENCE_LIMITS.perOrgMax}`,
        [controlId ?? null],
      );
      return (rows as Row[]).map(toOrgEvidenceDto);
    });
  }

  async addEvidence(user: AuthUser, req: CreateOrgEvidenceRequest, now: Date = new Date()): Promise<OrgEvidenceDto> {
    const control = findControl(req.controlId);
    if (!control) throw new BadRequestException('Unknown control id');
    if (!control.kinds.includes(req.kind)) {
      throw new BadRequestException(`Control ${control.id} accepts: ${control.kinds.join(', ')}`);
    }
    const collected = Date.parse(req.collectedAt);
    if (collected > now.getTime() + 86_400_000) throw new BadRequestException('collectedAt cannot be in the future');
    if (req.validUntil && Date.parse(req.validUntil) <= collected) throw new BadRequestException('validUntil must be after collectedAt');

    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const count = await client.query(`SELECT count(*)::int AS n FROM org_compliance_evidence`);
      if ((count.rows[0]?.n as number) >= ORG_EVIDENCE_LIMITS.perOrgMax) {
        throw new ConflictException('Evidence limit reached for this organisation');
      }
      if (req.supersedesId) {
        const prev = await client.query(`SELECT control_id FROM org_compliance_evidence WHERE id = $1::uuid`, [req.supersedesId]);
        if (prev.rows.length === 0 || prev.rows[0].control_id !== req.controlId) {
          throw new BadRequestException('supersedesId must be an existing record of the same control');
        }
      }
      const { rows } = await client.query(
        `INSERT INTO org_compliance_evidence
           (org_id, control_id, kind, title, description, collected_at, valid_until, location_ref, supersedes_id, recorded_by)
         VALUES ($1::uuid, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, $8, $9::uuid, $10::uuid)
         RETURNING ${COLS}`,
        [user.orgId, req.controlId, req.kind, req.title, req.note ?? null, req.collectedAt, req.validUntil ?? null,
          req.link, req.supersedesId ?? null, user.userId],
      );
      const dto = toOrgEvidenceDto(rows[0] as Row);
      // Labels only in the log: no title, note or link.
      await client.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
         VALUES ($1::uuid, $2::uuid, 'compliance.evidence_added', 'compliance_evidence', $3::uuid, $4::jsonb)`,
        [user.orgId, user.userId, dto.id, JSON.stringify({ controlId: dto.controlId, kind: dto.kind })],
      );
      return dto;
    });
  }

  async controlStates(user: AuthUser, now: Date = new Date()): Promise<{ states: OrgControlState[]; evidence: OrgEvidenceDto[] }> {
    const evidence = await this.listEvidence(user);
    // Same pure rules as the staff assessment. Fields that do not exist customer-side are filled with fixed labels.
    const asStaffShape: ComplianceEvidenceDto[] = evidence.map((e) => ({
      id: e.id, controlId: e.controlId, kind: e.kind, title: e.title, description: e.note, owner: 'customer',
      collectedAt: e.collectedAt, validUntil: e.validUntil, locationRef: e.link, supersedesId: e.supersedesId,
      recordedBy: 'customer', createdAt: e.createdAt,
    }));
    const assessment = generateGapAssessment(asStaffShape, now);
    return { states: toControlStates(assessment, COMPLIANCE_CATALOGUE), evidence };
  }

  async controls(user: AuthUser, now: Date = new Date()) {
    const { states } = await this.controlStates(user, now);
    return { version: COMPLIANCE_CATALOGUE_VERSION, controls: states };
  }

  async summary(user: AuthUser, now: Date = new Date()): Promise<OrgReadinessSummary> {
    return buildSummary((await this.controlStates(user, now)).states, now);
  }

  async reportJson(user: AuthUser, now: Date = new Date()): Promise<string> {
    const { states, evidence } = await this.controlStates(user, now);
    return buildReportJson(states, evidence, now);
  }

  async reportCsv(user: AuthUser, now: Date = new Date()): Promise<string> {
    const { states, evidence } = await this.controlStates(user, now);
    return buildReportCsv(states, evidence, now);
  }
}
