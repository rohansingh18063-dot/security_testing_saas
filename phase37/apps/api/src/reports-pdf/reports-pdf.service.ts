import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PDF_REPORT_FORMAT, REPORT_LIMITATIONS, TERMINAL_AUDIT_STATUSES, buildReportManifest, manifestHashOf } from '@audit/shared';
import type { PdfReportDto, PdfReportLinkResponse, PdfStatementKind, ReportManifest } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { StorageService } from '../storage/storage.service';
import { gatherAudit } from '../reports/report-gather';
import type { GatheredAudit } from '../reports/report-gather';
import { ReportLinkService } from '../reports/report-link.service';
import { MAX_REPORT_BYTES } from '../reports/report-types';
import { PdfLayoutError, renderReportPdf } from './report-pdf-renderer';
import { PDF_CONTENT_TYPE, pdfFileName, pdfReportObjectKey } from './pdf-keys';

const DEFAULT_REPORT_RETENTION_DAYS = 90;
const LIST_LIMIT = 200;

interface PdfRow {
  id: string;
  audit_id: string;
  object_key: string;
  size_bytes: string | number;
  manifest_hash: string;
  created_at: Date;
  expires_at: Date;
  project_name?: string;
  page_count?: number;
  statement_kind?: PdfStatementKind;
}

const toDto = (r: PdfRow): PdfReportDto => ({
  id: r.id,
  auditId: r.audit_id,
  projectName: r.project_name ?? '',
  format: PDF_REPORT_FORMAT,
  sizeBytes: Number(r.size_bytes),
  manifestHash: r.manifest_hash,
  pageCount: r.page_count ?? 0,
  statementKind: r.statement_kind ?? 'partial',
  createdAt: r.created_at.toISOString(),
  expiresAt: r.expires_at.toISOString(),
});

/**
 * PDF reports. Same pipeline as ReportsService (gather inside the tenant transaction -> one manifest -> render ->
 * private object in the 'reports' bucket -> metadata row), with the PDF renderer. The `reports` row (format 'pdf')
 * is what the existing retention sweep and list already understand; report_pdf_meta (migration 0030) holds the
 * facts about this rendering.
 */
@Injectable()
export class ReportsPdfService {
  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly links: ReportLinkService,
  ) {}

  /**
   * Must stay equal to ReportsService.buildManifest (private there) so the PDF carries the same manifest hash as the
   * HTML/JSON/CSV report of the same audit and time. TODO(integrator): export that function and delete this copy.
   */
  private buildManifest(g: GatheredAudit, generatedAt: Date): ReportManifest {
    const limitations = [...REPORT_LIMITATIONS];
    if (g.findingsTruncated) {
      limitations.push('This report lists only the first findings of this audit; the rest are in the findings view.');
    }
    return buildReportManifest({
      generatedAt: generatedAt.toISOString(),
      audit: g.audit,
      plan: g.plan,
      modules: g.modules,
      scannerManifest: g.scannerManifest,
      scores: g.scores,
      coverage: g.coverage,
      findings: g.findings,
      modulesNotAssessed: g.modulesNotAssessed,
      checksNotAssessed: g.checksNotAssessed,
      limitations,
      formulaVersion: g.formulaVersion,
    } as unknown as Parameters<typeof buildReportManifest>[0]);
  }

  async create(user: AuthUser, auditId: string): Promise<PdfReportDto> {
    const ctx = { orgId: user.orgId, userId: user.userId };
    const generatedAt = new Date();
    const prepared = await this.db.withTenant(ctx, async (client) => {
      const g = await gatherAudit(client, auditId);
      if (!g) return null;
      const pol = await client.query<{ report_retention_days: number }>(
        `SELECT report_retention_days FROM org_policies WHERE org_id = $1::uuid`,
        [user.orgId],
      );
      return { g, days: pol.rows[0]?.report_retention_days ?? DEFAULT_REPORT_RETENTION_DAYS };
    });
    if (!prepared) throw new NotFoundException('Audit not found');
    if (!(TERMINAL_AUDIT_STATUSES as readonly string[]).includes(prepared.g.audit.status)) {
      throw new ConflictException('A report can only be created once the audit has finished');
    }

    const manifest = this.buildManifest(prepared.g, generatedAt);
    const manifestHash = manifestHashOf(manifest);
    let rendered;
    try {
      rendered = renderReportPdf(manifest, manifestHash);
    } catch (e) {
      // Fail closed: a PDF whose limitations cannot sit on page 1 is not produced at all.
      if (e instanceof PdfLayoutError) throw new UnprocessableEntityException('The PDF report could not be laid out safely');
      throw e;
    }
    if (rendered.bytes.length > MAX_REPORT_BYTES) throw new PayloadTooLargeException('The report is too large to store');

    const reportId = randomUUID();
    const key = pdfReportObjectKey(user.orgId, reportId);
    const { sizeBytes, sha256 } = await this.storage.uploadStream({
      bucket: 'reports',
      key,
      body: Readable.from([rendered.bytes]),
      maxBytes: MAX_REPORT_BYTES,
      contentType: PDF_CONTENT_TYPE,
    });
    const expiresAt = new Date(generatedAt.getTime() + prepared.days * 86_400_000);
    const m = rendered.meta;

    try {
      return await this.db.withTenant(ctx, async (client) => {
        const ins = await client.query<PdfRow>(
          `INSERT INTO reports (id, org_id, audit_id, format, object_key, size_bytes, sha256, manifest_hash,
                                created_by, created_at, expires_at)
           VALUES ($1::uuid, $2::uuid, $3::uuid, 'pdf', $4, $5, decode($6, 'hex'), $7, $8::uuid,
                   $9::timestamptz, $10::timestamptz)
           RETURNING id, audit_id, size_bytes, manifest_hash, created_at, expires_at`,
          [reportId, user.orgId, auditId, key, sizeBytes, sha256, manifestHash, user.userId, generatedAt, expiresAt],
        );
        await client.query(
          `INSERT INTO report_pdf_meta (org_id, report_id, audit_id, renderer, renderer_version, page_count,
                                        statement_kind, assessed_module_count, not_assessed_module_count,
                                        findings_total, findings_listed, findings_truncated,
                                        limitations_on_first_page, masking_applied)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::int, $7, $8::int, $9::int, $10::int, $11::int, $12,
                   $13, $14)`,
          [
            user.orgId, reportId, auditId, m.renderer, m.rendererVersion, m.pageCount, m.statementKind,
            m.assessedModuleCount, m.notAssessedModuleCount, m.findingsTotal, m.findingsListed, m.findingsTruncated,
            m.limitationsOnFirstPage, m.maskingApplied,
          ],
        );
        await client.query(
          `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
           VALUES ($1::uuid, $2::uuid, 'report.created', 'report', $3::uuid, $4::jsonb)`,
          [user.orgId, user.userId, reportId, JSON.stringify({ auditId, format: 'pdf', sizeBytes, pageCount: m.pageCount })],
        );
        return toDto({
          ...ins.rows[0]!,
          object_key: key,
          project_name: prepared.g.audit.projectName,
          page_count: m.pageCount,
          statement_kind: m.statementKind,
        });
      });
    } catch (err) {
      await this.storage.deleteObject('reports', key).catch(() => undefined);
      throw err;
    }
  }

  async list(user: AuthUser): Promise<{ reports: PdfReportDto[] }> {
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const r = await client.query<PdfRow>(
        `SELECT r.id, r.audit_id, r.object_key, r.size_bytes, r.manifest_hash, r.created_at, r.expires_at,
                p.name AS project_name, m.page_count, m.statement_kind
           FROM reports r
           JOIN audits a ON a.id = r.audit_id
           JOIN projects p ON p.id = a.project_id
           LEFT JOIN report_pdf_meta m ON m.report_id = r.id
          WHERE r.format = 'pdf' AND r.expires_at > now()
          ORDER BY r.created_at DESC, r.id
          LIMIT $1::int`,
        [LIST_LIMIT],
      );
      return r.rows;
    });
    return { reports: rows.map(toDto) };
  }

  /** Foreign ids and non-PDF ids are 404 (RLS hides other tenants). Expired reports are gone. */
  private async loadRow(user: AuthUser, id: string): Promise<PdfRow> {
    const row = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const r = await client.query<PdfRow>(
        `SELECT id, audit_id, object_key, size_bytes, manifest_hash, created_at, expires_at
           FROM reports WHERE id = $1::uuid AND format = 'pdf'`,
        [id],
      );
      return r.rows[0];
    });
    if (!row) throw new NotFoundException('Report not found');
    if (row.expires_at.getTime() <= Date.now()) throw new GoneException('This report has expired');
    return row;
  }

  /** Signed 5-minute link, identical scheme to the other formats (HMAC over report id, user id and expiry). */
  async link(user: AuthUser, id: string): Promise<PdfReportLinkResponse> {
    const row = await this.loadRow(user, id);
    const { token, expiresAt } = this.links.sign(row.id, user.userId);
    return { url: `/v1/reports/pdf/${row.id}/download?token=${encodeURIComponent(token)}`, expiresAt: expiresAt.toISOString() };
  }

  /** Session AND token. The object key comes only from the reports row, never from the request. */
  async openDownload(user: AuthUser, id: string, token: unknown): Promise<{ stream: NodeJS.ReadableStream; fileName: string }> {
    const row = await this.loadRow(user, id);
    if (!this.links.verify(token, row.id, user.userId)) {
      throw new ForbiddenException('The download link is invalid or has expired');
    }
    const stream = await this.storage.getObjectStream('reports', row.object_key);
    return { stream, fileName: pdfFileName(row.id) };
  }
}
