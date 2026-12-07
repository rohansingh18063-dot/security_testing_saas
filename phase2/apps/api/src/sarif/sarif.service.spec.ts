import { NotFoundException } from '@nestjs/common';
import { SarifService } from './sarif.service';
import { SarifController } from './sarif.controller';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const AID = '55555555-5555-4555-8555-555555555555';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

function setup(visible: boolean, rows: unknown[] = []) {
  const query = jest.fn(async (sql: string, _p?: unknown[]) => {
    if (sql.includes('FROM audits a')) return { rows: visible ? [{ id: AID, name: 'Demo' }] : [] };
    if (sql.includes('FROM audit_findings')) return { rows };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new SarifService({ withTenant } as never), query, withTenant };
}

describe('SarifService', () => {
  it('404 for a hidden audit and never reads findings', async () => {
    const m = setup(false);
    await expect(m.svc.build(user, AID)).rejects.toBeInstanceOf(NotFoundException);
    expect(m.query.mock.calls.some((c) => String(c[0]).includes('audit_findings'))).toBe(false);
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
  });

  it('binds the audit id, never selects evidence, and maps rows', async () => {
    const m = setup(true, [
      { module_id: '06', rule_id: 'aws-key', title: 'Possible AWS key', description: null, severity: 'critical', file_path: 'a.env', line: 2 },
    ]);
    const log = await m.svc.build(user, AID);
    for (const c of m.query.mock.calls) {
      expect(c[1]).toEqual([AID]);
      expect(String(c[0])).not.toContain('evidence');
    }
    expect(log.runs[0]!.results[0]!.level).toBe('error');
    expect(log.runs[0]!.properties.truncated).toBe(false);
  });

  it('flags truncation when more than the cap is returned', async () => {
    const row = { module_id: '01', rule_id: 'r', title: 't', description: null, severity: 'low', file_path: null, line: null };
    const m = setup(true, Array.from({ length: 20001 }, () => row));
    const log = await m.svc.build(user, AID);
    expect(log.runs[0]!.properties.truncated).toBe(true);
    expect(log.runs[0]!.results).toHaveLength(20000);
  });
});

describe('SarifController', () => {
  it('returns serialised JSON text', async () => {
    const m = setup(true, []);
    const out = await new SarifController(m.svc).download(user, AID);
    expect(JSON.parse(out).version).toBe('2.1.0');
  });
});
