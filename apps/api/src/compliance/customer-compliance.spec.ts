import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  COMPLIANCE_CATALOGUE, CreateOrgEvidenceRequestSchema, NOT_ATTESTED_STATEMENT, ORG_EVIDENCE_LIMITS, PERMISSION_CATALOGUE,
  DEFAULT_MEMBER_PERMISSIONS,
} from '@audit/shared';
import { PERMISSIONS_KEY } from '../auth/permission-metadata';
import { SessionGuard } from '../auth/session.guard';
import { CustomerComplianceController } from './customer-compliance.controller';
import { CustomerComplianceService } from './customer-compliance.service';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '33333333-3333-4333-8333-333333333333';
const USER = '22222222-2222-4222-8222-222222222222';
const userA = { userId: USER, orgId: ORG_A, role: 'owner' as const, sessionId: 's' };
const NOW = new Date('2026-12-07T00:00:00Z');

type StoredRow = Record<string, unknown> & { org_id: string };

/** In-memory fake of org_compliance_evidence that applies the same org filter RLS would (current org only). */
function makeDb(seed: StoredRow[] = []) {
  const table: StoredRow[] = [...seed];
  const tenants: string[] = [];
  const queries: string[] = [];
  const db = {
    withoutTenant: jest.fn(async () => {
      throw new Error('customer compliance must never use withoutTenant');
    }),
    withTenant: jest.fn(async (t: { orgId: string }, fn: (c: unknown) => Promise<unknown>) => {
      tenants.push(t.orgId);
      const visible = () => table.filter((r) => r.org_id === t.orgId);
      const query = jest.fn(async (sql: string, params: unknown[] = []) => {
        queries.push(sql);
        if (sql.includes('count(*)')) return { rows: [{ n: visible().length }] };
        if (sql.startsWith('SELECT control_id')) return { rows: visible().filter((r) => r.id === params[0]).map((r) => ({ control_id: r.control_id })) };
        if (sql.includes('FROM org_compliance_evidence')) {
          return { rows: visible().filter((r) => !params[0] || r.control_id === params[0]) };
        }
        if (sql.includes('INSERT INTO org_compliance_evidence')) {
          const row: StoredRow = {
            id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(table.length).padStart(12, '0')}`,
            org_id: params[0] as string, control_id: params[1], kind: params[2], title: params[3], description: params[4],
            collected_at: new Date(params[5] as string), valid_until: params[6] ? new Date(params[6] as string) : null,
            location_ref: params[7], supersedes_id: params[8], attestation: 'customer_attested', created_at: NOW,
          };
          table.push(row);
          return { rows: [row] };
        }
        return { rows: [] };
      });
      return fn({ query });
    }),
  };
  return { db, table, tenants, queries };
}

const valid = {
  controlId: 'AC-02', kind: 'access_review' as const, title: 'Q4 access review',
  link: 'https://docs.example.com/review-q4', collectedAt: '2026-12-01T00:00:00Z',
};
const svcOf = (db: unknown) => new CustomerComplianceService(db as never);

describe('request schema caps', () => {
  it('accepts a link and note within limits', () => {
    expect(CreateOrgEvidenceRequestSchema.safeParse({ ...valid, note: 'ok' }).success).toBe(true);
  });
  it('rejects over-long title, note and link', () => {
    const bad = (o: object) => CreateOrgEvidenceRequestSchema.safeParse({ ...valid, ...o }).success;
    expect(bad({ title: 'x'.repeat(ORG_EVIDENCE_LIMITS.titleMax + 1) })).toBe(false);
    expect(bad({ note: 'x'.repeat(ORG_EVIDENCE_LIMITS.noteMax + 1) })).toBe(false);
    expect(bad({ link: `https://a.example.com/${'x'.repeat(ORG_EVIDENCE_LIMITS.linkMax)}` })).toBe(false);
  });
  it('requires an https link without credentials, and rejects unknown fields and secrets', () => {
    const bad = (o: object) => CreateOrgEvidenceRequestSchema.safeParse({ ...valid, ...o }).success;
    expect(bad({ link: undefined })).toBe(false);
    expect(bad({ link: 'http://docs.example.com/x' })).toBe(false);
    expect(bad({ link: 'javascript:alert(1)' })).toBe(false);
    expect(bad({ link: 'https://user:pw@docs.example.com/x' })).toBe(false);
    expect(bad({ state: 'met' })).toBe(false);
    expect(bad({ readiness: 'met' })).toBe(false);
    expect(bad({ note: 'password: hunter2hunter2' })).toBe(false);
  });
});

describe('permission', () => {
  it('compliance.manage exists, is owner-only and is not a default member permission', () => {
    const def = PERMISSION_CATALOGUE.find((d) => d.id === 'compliance.manage');
    expect(def?.ownerOnly).toBe(true);
    expect(DEFAULT_MEMBER_PERMISSIONS as readonly string[]).not.toContain('compliance.manage');
  });
  it('every route of the controller requires it (class-level, no per-route override)', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, CustomerComplianceController)).toEqual(['compliance.manage']);
    const proto = CustomerComplianceController.prototype as unknown as Record<string, object>;
    for (const n of Object.getOwnPropertyNames(proto).filter((k) => k !== 'constructor')) {
      expect(Reflect.getMetadata(PERMISSIONS_KEY, proto[n]!)).toBeUndefined();
    }
  });
  async function run(role: 'owner' | 'member', handler: string): Promise<boolean> {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('auth_get_session')) return { rows: [{ session_id: 's', user_id: 'u', org_id: 'o', role, expires_at: new Date() }] };
      if (sql.includes('auth_login_policy')) return { rows: [{ mfa_required: false, grace_ends_at: null, mfa_enabled: false }] };
      return { rows: [{ role, custom_permissions: null }] };
    });
    const exec = async (fn: (c: { query: typeof query }) => unknown) => fn({ query });
    const guard = new SessionGuard({ withoutTenant: exec, withTenant: (_t: unknown, fn: never) => exec(fn) } as never, new Reflector());
    const ctx = {
      getHandler: () => (CustomerComplianceController.prototype as unknown as Record<string, () => void>)[handler],
      getClass: () => CustomerComplianceController,
      switchToHttp: () => ({ getRequest: () => ({ headers: { cookie: `audit_session=${'a'.repeat(43)}` }, method: 'GET', path: '/v1/x' }) }),
    } as unknown as ExecutionContext;
    return guard.canActivate(ctx);
  }
  it.each(['controls', 'evidence', 'addEvidence', 'summary', 'reportJson', 'reportCsv'])('%s: member is refused, owner allowed', async (h) => {
    await expect(run('member', h)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(run('owner', h)).resolves.toBe(true);
  });
});

describe('org isolation', () => {
  const rowB: StoredRow = {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', org_id: ORG_B, control_id: 'AC-02', kind: 'access_review', title: 'OTHER ORG SECRET TITLE',
    description: null, collected_at: new Date('2026-12-02T00:00:00Z'), valid_until: null, location_ref: 'https://other.example.com/x',
    supersedes_id: null, attestation: 'customer_attested', created_at: NOW,
  };
  it('lists, summarises and reports only the caller org, always in tenant context', async () => {
    const { db, tenants } = makeDb([rowB]);
    const svc = svcOf(db);
    expect(await svc.listEvidence(userA)).toEqual([]);
    expect((await svc.summary(userA, NOW)).counts.met).toBe(0);
    const json = await svc.reportJson(userA, NOW);
    const csv = await svc.reportCsv(userA, NOW);
    for (const out of [json, csv]) expect(out).not.toContain('OTHER ORG');
    expect(tenants.every((t) => t === ORG_A)).toBe(true);
    expect(db.withoutTenant).not.toHaveBeenCalled();
  });
  it('writes with the caller org id and cannot supersede another org row', async () => {
    const { db, table } = makeDb([rowB]);
    const svc = svcOf(db);
    const dto = await svc.addEvidence(userA, { ...valid } as never, NOW);
    expect(table.find((r) => r.id === dto.id)?.org_id).toBe(ORG_A);
    await expect(svc.addEvidence(userA, { ...valid, supersedesId: rowB.id as string } as never, NOW)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('never returns staff-only fields', async () => {
    const { db } = makeDb();
    const dto = await svcOf(db).addEvidence(userA, { ...valid } as never, NOW);
    expect(Object.keys(dto).sort()).toEqual(['attestation', 'collectedAt', 'controlId', 'createdAt', 'id', 'kind', 'link', 'note', 'supersedesId', 'title', 'validUntil']);
  });
});

describe('no evidence, no met', () => {
  it('with no evidence every control is not_assessed and none is met', async () => {
    const { db } = makeDb();
    const { controls } = await svcOf(db).controls(userA, NOW);
    expect(controls).toHaveLength(COMPLIANCE_CATALOGUE.length);
    expect(controls.every((c) => c.readiness === 'not_assessed' && c.basis === null)).toBe(true);
    const s = await svcOf(db).summary(userA, NOW);
    expect(s.counts).toEqual({ total: COMPLIANCE_CATALOGUE.length, met: 0, notMet: 0, notAssessed: COMPLIANCE_CATALOGUE.length });
  });
  it('current evidence makes exactly that control met and labels it customer-attested; stale is not_met', async () => {
    const { db } = makeDb();
    const svc = svcOf(db);
    await svc.addEvidence(userA, { ...valid } as never, NOW);
    await svc.addEvidence(userA, { ...valid, controlId: 'AC-01', kind: 'access_review', collectedAt: '2025-01-01T00:00:00Z' } as never, NOW);
    const { controls } = await svc.controls(userA, NOW);
    const by = (id: string) => controls.find((c) => c.control.id === id)!;
    expect(by('AC-02').readiness).toBe('met');
    expect(by('AC-02').basis).toBe('customer_attested');
    expect(by('AC-01').readiness).toBe('not_met');
    expect(controls.filter((c) => c.readiness === 'met')).toHaveLength(1);
  });
  it('an evidence kind the control does not accept is refused', async () => {
    const { db } = makeDb();
    await expect(svcOf(db).addEvidence(userA, { ...valid, kind: 'other' } as never, NOW)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('refuses unknown control, future date, bad validity window and the per-org cap', async () => {
    const { db } = makeDb();
    const svc = svcOf(db);
    await expect(svc.addEvidence(userA, { ...valid, controlId: 'ZZ-99' } as never, NOW)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.addEvidence(userA, { ...valid, collectedAt: '2027-01-01T00:00:00Z' } as never, NOW)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.addEvidence(userA, { ...valid, validUntil: '2026-11-01T00:00:00Z' } as never, NOW)).rejects.toBeInstanceOf(BadRequestException);
    const full = makeDb(Array.from({ length: ORG_EVIDENCE_LIMITS.perOrgMax }, (_, i) => ({ id: String(i), org_id: ORG_A }) as StoredRow));
    await expect(svcOf(full.db).addEvidence(userA, { ...valid } as never, NOW)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('report wording', () => {
  it('has the not-attested statement and never says compliant or certified', async () => {
    const { db } = makeDb();
    const svc = svcOf(db);
    await svc.addEvidence(userA, { ...valid } as never, NOW);
    for (const out of [await svc.reportJson(userA, NOW), await svc.reportCsv(userA, NOW)]) {
      expect(out).toContain('NOT SOC 2 attested');
      expect(out).toContain('customer-attested');
      expect(out).not.toMatch(/compliant|certified/i);
      // "certification" appears only in the negation.
      for (const m of out.matchAll(/certification/gi)) expect(out.slice(Math.max(0, m.index! - 40), m.index!)).toMatch(/not .*$/i);
    }
    expect(NOT_ATTESTED_STATEMENT).not.toMatch(/compliant|certified/i);
    expect(JSON.parse(await svc.reportJson(userA, NOW)).statement).toBe(NOT_ATTESTED_STATEMENT);
  });
  it('csv guards formula cells in customer text', async () => {
    const { db } = makeDb();
    const svc = svcOf(db);
    await svc.addEvidence(userA, { ...valid, title: '=HYPERLINK("x")' } as never, NOW);
    expect(await svc.reportCsv(userA, NOW)).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
