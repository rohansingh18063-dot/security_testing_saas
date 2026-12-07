// Written, NOT run (build-only phase). Jest; fakes mirror ../reports/reports.service.spec.ts.
import { ForbiddenException, GoneException, NotFoundException } from '@nestjs/common';
import { ReportLinkService } from '../reports/report-link.service';
import { ReportsPdfService } from './reports-pdf.service';
import { pdfReportObjectKey } from './pdf-keys';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const AID = '55555555-5555-4555-8555-555555555555';
const RID = '66666666-6666-4666-8666-666666666666';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };
const FAKE_SECRET = 'test-only-report-url-secret-0123456789abcdef';
const links = () => new ReportLinkService({ get: () => FAKE_SECRET } as never);

const auditRow = {
  id: AID, profile: 'standard', status: 'completed', plan: { willRun: [], willNotRun: [] },
  created_at: new Date('2026-01-01T00:00:00Z'), finished_at: new Date('2026-01-01T00:05:00Z'),
  project_name: 'Demo', content_hash_hex: 'ab'.repeat(32),
};
const pdfRow = (over: Record<string, unknown> = {}) => ({
  id: RID, audit_id: AID, object_key: `tenants/${ORG}/reports/${RID}.pdf`, size_bytes: 10, manifest_hash: 'h',
  created_at: new Date('2026-01-01T00:10:00Z'), expires_at: new Date(Date.now() + 86_400_000), ...over,
});

function setup(o: { row?: Record<string, unknown> | null; modules?: unknown[] } = {}) {
  const inserts: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('INSERT')) {
      inserts.push({ sql, params });
      return { rows: sql.includes('INTO reports') ? [pdfRow({ id: params[0] })] : [] };
    }
    if (sql.includes('FROM audits a')) return { rows: [auditRow] };
    if (sql.includes('FROM audit_modules')) return { rows: o.modules ?? [] };
    if (sql.includes('FROM check_results') || sql.includes('FROM score_summaries') || sql.includes('FROM audit_findings')) return { rows: [] };
    if (sql.includes('FROM org_policies')) return { rows: [{ report_retention_days: 90 }] };
    if (sql.includes('FROM reports')) return { rows: o.row === null ? [] : [o.row ?? pdfRow()] };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  const uploadStream = jest.fn(async (a: { body: unknown }) => ({ sizeBytes: 123, sha256: 'cd'.repeat(32), body: a.body }));
  const storage = { uploadStream, deleteObject: jest.fn(async () => undefined), getObjectStream: jest.fn(async () => ({ pipe: jest.fn(), on: jest.fn() })) };
  return { svc: new ReportsPdfService({ withTenant } as never, storage as never, links()), query, withTenant, storage, inserts };
}

describe('ReportsPdfService', () => {
  it('create stores an application/pdf object under the tenant prefix and records meta in the same transaction', async () => {
    const { svc, storage, inserts } = setup();
    const dto = await svc.create(user, AID);
    expect(dto.format).toBe('pdf');
    const up = storage.uploadStream.mock.calls[0]![0] as unknown as { bucket: string; key: string; contentType: string };
    expect(up.bucket).toBe('reports');
    expect(up.contentType).toBe('application/pdf');
    expect(up.key.startsWith(`tenants/${ORG}/reports/`) && up.key.endsWith('.pdf')).toBe(true);
    expect(inserts.some((i) => i.sql.includes('INTO report_pdf_meta'))).toBe(true);
    expect(inserts.some((i) => i.sql.includes("'report.created'"))).toBe(true);
    // A zero-module audit is recorded as such, never as assessed.
    const meta = inserts.find((i) => i.sql.includes('INTO report_pdf_meta'))!;
    expect(meta.params).toContain('nothing_assessed');
  });

  it('every SQL statement is parameterised: no interpolated ids', async () => {
    const { svc, query } = setup();
    await svc.create(user, AID);
    await svc.list(user);
    for (const [sql] of query.mock.calls) expect(sql).not.toContain(AID);
  });

  it('every tenant read goes through withTenant with the caller identity', async () => {
    const { svc, withTenant } = setup();
    await svc.list(user);
    await svc.link(user, RID);
    for (const c of withTenant.mock.calls) expect(c[0]).toEqual({ orgId: ORG, userId: USER });
  });

  it('removes the uploaded object when the database insert fails', async () => {
    const { svc, storage, query } = setup();
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('INTO reports')) throw new Error('db down');
      if (sql.includes('FROM audits a')) return { rows: [auditRow] };
      if (sql.includes('FROM org_policies')) return { rows: [{ report_retention_days: 90 }] };
      return { rows: [] };
    });
    await expect(svc.create(user, AID)).rejects.toThrow('db down');
    expect(storage.deleteObject).toHaveBeenCalledTimes(1);
  });

  it('unknown or non-PDF ids are 404, expired ones 410', async () => {
    await expect(setup({ row: null }).svc.link(user, RID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ row: pdfRow({ expires_at: new Date(Date.now() - 1000) }) }).svc.link(user, RID)).rejects.toBeInstanceOf(GoneException);
  });

  it('link is a 5-minute signed URL and the download requires a valid token for this user', async () => {
    const { svc } = setup();
    const l = await svc.link(user, RID);
    const ttl = new Date(l.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(300_000);
    const token = decodeURIComponent(new URL(l.url, 'http://x').searchParams.get('token')!);
    await expect(svc.openDownload(user, RID, token)).resolves.toMatchObject({ fileName: `audit-report-${RID}.pdf` });
    await expect(svc.openDownload(user, RID, 'bad')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.openDownload({ ...user, userId: '99999999-9999-4999-8999-999999999999' }, RID, token)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('the object key comes from the row, and key building rejects non-UUIDs', async () => {
    const { svc, storage } = setup({ row: pdfRow({ object_key: `tenants/${ORG}/reports/other.pdf` }) });
    const t = decodeURIComponent(new URL((await svc.link(user, RID)).url, 'http://x').searchParams.get('token')!);
    await svc.openDownload(user, RID, t);
    expect(storage.getObjectStream).toHaveBeenCalledWith('reports', `tenants/${ORG}/reports/other.pdf`);
    expect(() => pdfReportObjectKey('../x', RID)).toThrow();
    expect(() => pdfReportObjectKey(ORG, '../../x')).toThrow();
  });
});
