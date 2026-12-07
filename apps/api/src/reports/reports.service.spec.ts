import { ForbiddenException, GoneException, NotFoundException } from '@nestjs/common';
import { ReportLinkService } from './report-link.service';
import { ReportsService } from './reports.service';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const AID = '55555555-5555-4555-8555-555555555555';
const RID = '66666666-6666-4666-8666-666666666666';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };
const FAKE_SECRET = 'test-only-report-url-secret-0123456789abcdef';

const links = () => new ReportLinkService({ get: () => FAKE_SECRET } as never);

const auditRow = {
  id: AID,
  profile: 'standard',
  status: 'completed',
  plan: { willRun: [], willNotRun: [] },
  created_at: new Date('2026-01-01T00:00:00Z'),
  finished_at: new Date('2026-01-01T00:05:00Z'),
  project_name: 'Demo',
  content_hash_hex: 'ab'.repeat(32),
};

function setup(o: { reportRow?: Record<string, unknown> | null; modules?: unknown[]; checks?: unknown[] } = {}) {
  const query = jest.fn(async (sql: string, _p?: unknown[]) => {
    if (sql.includes('FROM audits a')) return { rows: [auditRow] };
    if (sql.includes('FROM audit_modules')) {
      return {
        rows: o.modules ?? [
          { module_id: '06', status: 'completed', reason_code: null, reason: null, result_summary: { scanner: 'gitleaks', scannerVersion: '8.0.0-fake' } },
        ],
      };
    }
    if (sql.includes('FROM check_results')) return { rows: o.checks ?? [] };
    if (sql.includes('FROM score_summaries')) return { rows: [] };
    if (sql.includes('FROM audit_findings')) return { rows: [] };
    if (sql.includes('FROM org_policies')) return { rows: [{ report_retention_days: 90 }] };
    if (sql.includes('FROM reports')) return { rows: o.reportRow === null ? [] : [o.reportRow ?? defaultReportRow()] };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  const getObjectStream = jest.fn(async () => ({ pipe: jest.fn(), on: jest.fn() }));
  const storage = { getObjectStream, uploadStream: jest.fn(), deleteObject: jest.fn() };
  const svc = new ReportsService({ withTenant } as never, storage as never, links());
  return { svc, query, withTenant, storage };
}

const defaultReportRow = () => ({
  id: RID,
  audit_id: AID,
  format: 'html',
  // Deliberately a different key than anything built from request input.
  object_key: `tenants/${ORG}/reports/${RID}.html`,
  size_bytes: 10,
  manifest_hash: 'h',
  created_at: new Date('2026-01-01T00:10:00Z'),
  expires_at: new Date(Date.now() + 86_400_000),
});

describe('ReportsService', () => {
  it('reads every tenant table through withTenant with the caller identity', async () => {
    const { svc, withTenant } = setup();
    await svc.list(user);
    await svc.preview(user, RID);
    expect(withTenant).toHaveBeenCalled();
    for (const call of withTenant.mock.calls) expect(call[0]).toEqual({ orgId: ORG, userId: USER });
  });

  it('preview of an audit with no not-assessed modules still has the required sections', async () => {
    const { svc } = setup();
    const m = await svc.preview(user, RID);
    expect(m.modulesNotAssessed).toEqual([]); // present, even when empty
    expect(m.limitations.length).toBeGreaterThan(0);
    expect(m.scannerManifest).toEqual([{ scanner: 'gitleaks', version: '8.0.0-fake', moduleId: '06' }]);
    expect(m.scores).toBeNull(); // no score_summaries row: null, never invented
  });

  it('lists a module that did not run under modulesNotAssessed with its reason', async () => {
    const { svc } = setup({
      modules: [{ module_id: '05', status: 'not_assessed', reason_code: 'tool_unavailable', reason: 'Scanner missing', result_summary: null }],
    });
    const m = await svc.preview(user, RID);
    expect(m.modulesNotAssessed).toHaveLength(1);
    expect(m.modulesNotAssessed[0]).toMatchObject({ moduleId: '05', reasonCode: 'tool_unavailable' });
  });

  it('checksNotAssessed lists not_assessed/error checks with name, code and reason (query filters outcome)', async () => {
    const { svc, query } = setup({
      checks: [{ module_id: '06', check_id: 'secrets_in_git_history', reason_code: 'no_git_history', reason: 'No git history in the upload' }],
    });
    const m = await svc.preview(user, RID);
    expect(m.checksNotAssessed).toEqual([
      { moduleId: '06', checkId: 'secrets_in_git_history', name: 'Secrets in git history', reasonCode: 'no_git_history', reason: 'No git history in the upload' },
    ]);
    const sql = String(query.mock.calls.find(([q]) => String(q).includes('FROM check_results'))![0]);
    expect(sql).toContain("outcome IN ('not_assessed', 'error')");
    expect(sql).not.toMatch(/evidence/i);
  });

  it('checksNotAssessed is present and empty when every check was assessed', async () => {
    const { svc } = setup();
    expect((await svc.preview(user, RID)).checksNotAssessed).toEqual([]);
  });

  it('404 for a report that RLS hides (foreign or unknown)', async () => {
    const { svc } = setup({ reportRow: null });
    await expect(svc.link(user, RID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.openDownload(user, RID, 'x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('410 for an expired report', async () => {
    const { svc } = setup({ reportRow: { ...defaultReportRow(), expires_at: new Date(Date.now() - 1000) } });
    await expect(svc.link(user, RID)).rejects.toBeInstanceOf(GoneException);
  });

  it('download needs a valid token: missing, tampered and other-user tokens are 403 and never touch storage', async () => {
    const { svc, storage } = setup();
    await expect(svc.openDownload(user, RID, undefined)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.openDownload(user, RID, 'garbage')).rejects.toBeInstanceOf(ForbiddenException);
    const otherUsersToken = links().sign(RID, '99999999-9999-4999-8999-999999999999').token;
    await expect(svc.openDownload(user, RID, otherUsersToken)).rejects.toBeInstanceOf(ForbiddenException);
    expect(storage.getObjectStream).not.toHaveBeenCalled();
  });

  it('download streams the key stored in the reports row (never request input)', async () => {
    const { svc, storage } = setup();
    const { url } = await svc.link(user, RID);
    const token = decodeURIComponent(url.split('token=')[1]!);
    const out = await svc.openDownload(user, RID, token);
    expect(storage.getObjectStream).toHaveBeenCalledWith('reports', `tenants/${ORG}/reports/${RID}.html`);
    expect(out.format).toBe('html');
    expect(out.fileName).toBe(`audit-report-${RID}.html`);
  });

  it('openDownload signature has no key/path parameter (key can only come from the row)', () => {
    expect(ReportsService.prototype.openDownload.length).toBe(3); // (user, id, token)
  });
});
