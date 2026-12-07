import { NotFoundException } from '@nestjs/common';
import { MASK_FIXED } from '@audit/shared';
import { AuditFindingsService } from './audit-findings.service';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const AID = '55555555-5555-4555-8555-555555555555';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

function setup(auditVisible: boolean, findings: unknown[] = []) {
  const query = jest.fn(async (sql: string, _p?: unknown[]) => {
    if (sql.includes('FROM audits a')) return { rows: auditVisible ? [{ id: AID }] : [] };
    if (sql.includes('FROM audit_findings')) return { rows: findings };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new AuditFindingsService({ withTenant } as never), query, withTenant };
}

describe('AuditFindingsService', () => {
  it('404 for an audit RLS hides (foreign org) and never queries findings', async () => {
    const m = setup(false);
    await expect(m.svc.list(user, AID)).rejects.toBeInstanceOf(NotFoundException);
    expect(m.query.mock.calls.some((c) => String(c[0]).includes('audit_findings'))).toBe(false);
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
  });

  it('passes moduleId as a bound parameter and masks violating evidence', async () => {
    const m = setup(true, [
      {
        id: '66666666-6666-4666-8666-666666666666',
        audit_id: AID,
        module_id: '06',
        rule_id: 'x',
        title: 't',
        severity: 'low',
        confidence: 'potential',
        file_path: null,
        line: null,
        evidence_masked: 'not-the-mask',
        cwe: [],
        created_at: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    const res = await m.svc.list(user, AID, '06');
    expect(res.findings[0]!.evidenceMasked).toBe(MASK_FIXED);
    expect(m.query.mock.calls[1]![1]).toEqual([AID, '06']);
  });
});
