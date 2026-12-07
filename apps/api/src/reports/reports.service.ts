import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import {
  TERMINAL_AUDIT_STATUSES,
  manifestHashOf,
  renderReportCsv,
  renderReportHtml,
  renderReportJson,
} from '@audit/shared';
import type { ReportDto, ReportLinkResponse, ReportListResponse, ReportManifest } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { StorageService } from '../storage/storage.service';
import { buildManifestFromGathered } from './report-manifest';
import { gatherAudit } from './report-gather';
import type { GatheredAudit } from './report-gather';
import { REPORT_FORMAT_INFO, reportObjectKey } from './report-keys';
import { ReportLinkService } from './report-link.service';
import { MAX_REPORT_BYTES } from './report-types';
import type { ReportFormat, ReportRow } from './report-types';

const DEFAULT_REPORT_RETENTION_DAYS = 90;
const LIST_LIMIT = 200;

const toDto = (r: ReportRow): ReportDto => ({
  id: r.id,
  auditId: r.audit_id,
  projectName: r.project_name ?? '',
  format: r.format,
  sizeBytes: Number(r.size_bytes),
  manifestHash: r.manifest_hash,
  createdAt: r.created_at.toISOString(),
  expiresAt: r.expires_at.toISOString(),
});

@Injectable()
export class ReportsService {
  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly links: ReportLinkService,
  ) {}

  /** Shared with ReportsPdfService through report-manifest.ts so all formats carry the same manifest hash. */
  private buildManifest(g: GatheredAudit, generatedAt: Date): ReportManifest {
    return buildManifestFromGathered(g, generatedAt);
  }

  private render(manifest: ReportManifest, format: ReportFormat): string {
    if (format === 'html') return renderReportHtml(manifest);
    if (format === 'json') return renderReportJson(manifest);
    return renderReportCsv(manifest);
  }

  async create(user: AuthUser, auditId: string, format: ReportFormat): Promise<ReportDto> {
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
    const body = Buffer.from(this.render(manifest, format), 'utf8');
    if (body.length > MAX_REPORT_BYTES) throw new PayloadTooLargeException('The report is too large to store');

    const reportId = randomUUID();
    const key = reportObjectKey(user.orgId, reportId, format);
    const { sizeBytes, sha256 } = await this.storage.uploadStream({
      bucket: 'reports',
      key,
      body: Readable.from([body]),
      maxBytes: MAX_REPORT_BYTES,
      contentType: REPORT_FORMAT_INFO[format].contentType,
    });
    const expiresAt = new Date(generatedAt.getTime() + prepared.days * 86_400_000);

    try {
      return await this.db.withTenant(ctx, async (client) => {
        const ins = await client.query<ReportRow>(
          `INSERT INTO reports (id, org_id, audit_id, format, object_key, size_bytes, sha256, manifest_hash,
                                created_by, created_at, expires_at)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::bigint, decode($7, 'hex'), $8, $9::uuid,
                   $10::timestamptz, $11::timestamptz)
           RETURNING id, audit_id, format, size_bytes, manifest_hash, created_at, expires_at`,
          [reportId, user.orgId, auditId, format, key, sizeBytes, sha256, manifestHash, user.userId, generatedAt, expiresAt],
        );
        await client.query(
          `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
           VALUES ($1::uuid, $2::uuid, 'report.created', 'report', $3::uuid, $4::jsonb)`,
          [user.orgId, user.userId, reportId, JSON.stringify({ auditId, format, sizeBytes })],
        );
        return toDto({ ...ins.rows[0]!, project_name: prepared.g.audit.projectName });
      });
    } catch (err) {
      // Do not leave an orphan object that no row points to.
      await this.storage.deleteObject('reports', key).catch(() => undefined);
      throw err;
    }
  }

  async list(user: AuthUser): Promise<ReportListResponse> {
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const r = await client.query<ReportRow>(
        `SELECT r.id, r.audit_id, r.format, r.size_bytes, r.manifest_hash, r.created_at, r.expires_at,
                p.name AS project_name
           FROM reports r
           JOIN audits a ON a.id = r.audit_id
           JOIN projects p ON p.id = a.project_id
          WHERE r.expires_at > now() AND r.format <> 'pdf'
          ORDER BY r.created_at DESC, r.id
          LIMIT $1::int`,
        [LIST_LIMIT],
      );
      return r.rows;
    });
    return { reports: rows.map(toDto) };
  }

  /** Foreign or unknown ids are 404 (RLS hides other tenants' rows). Expired reports are gone. */
  private async loadRow(user: AuthUser, id: string): Promise<ReportRow> {
    const row = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const r = await client.query<ReportRow>(
        `SELECT id, audit_id, format, object_key, size_bytes, manifest_hash, created_at, expires_at
           FROM reports WHERE id = $1::uuid AND format <> 'pdf'`,
        [id],
      );
      return r.rows[0];
    });
    if (!row) throw new NotFoundException('Report not found');
    if (row.expires_at.getTime() <= Date.now()) throw new GoneException('This report has expired');
    return row;
  }

  /** The manifest, regenerated from append-only audit data at the report's creation time. */
  async preview(user: AuthUser, id: string): Promise<ReportManifest> {
    const row = await this.loadRow(user, id);
    const g = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (c) => gatherAudit(c, row.audit_id));
    if (!g) throw new NotFoundException('Report not found');
    return this.buildManifest(g, row.created_at);
  }

  async link(user: AuthUser, id: string): Promise<ReportLinkResponse> {
    const row = await this.loadRow(user, id);
    const { token, expiresAt } = this.links.sign(row.id, user.userId);
    // Relative to the API origin (global /v1 prefix); the token is URL-safe.
    return { url: `/v1/reports/${row.id}/download?token=${encodeURIComponent(token)}`, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Session AND token. The object key comes only from the reports row, never from the request.
   * The controller sets the response headers.
   */
  async openDownload(
    user: AuthUser,
    id: string,
    token: unknown,
  ): Promise<{ stream: NodeJS.ReadableStream; format: ReportFormat; fileName: string }> {
    const row = await this.loadRow(user, id);
    if (!this.links.verify(token, row.id, user.userId)) {
      throw new ForbiddenException('The download link is invalid or has expired');
    }
    const stream = await this.storage.getObjectStream('reports', row.object_key);
    return { stream, format: row.format, fileName: `audit-report-${row.id}.${REPORT_FORMAT_INFO[row.format].ext}` };
  }
}
