import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth';
import type { DbService } from '../db/db.service';
import { ByokSecretsService } from './byok-secrets.service';
import { TenantKeyService } from './tenant-key.service';
import { TenantShredService } from './tenant-shred.service';
import { MemoryKeyStore, ORG_A, ORG_B, USER_1, newLocalKek, testConfig } from './testing/fixtures';

const FAKE_KEY = 'sk-ant-FAKEFAKEFAKE-not-a-real-key-0000';

type SecretRow = { id: string; org_id: string; ref: string; provider: string; status: string; envelope: string | null; created_at: Date; rotated_at: Date | null };

/** Tiny fake of just the SQL shapes the service issues. It keys on the statement text, so a changed query fails loudly. */
function fakeDb() {
  const rows: SecretRow[] = [];
  const audit: { action: string; metadata: string }[] = [];
  const log: { sql: string; params: unknown[] }[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    log.push({ sql, params });
    if (sql.includes('INSERT INTO tenant_secrets')) {
      const [id, orgId, ref, provider, envelope] = params as string[];
      const existing = rows.find((r) => r.org_id === orgId && r.ref === ref);
      if (existing) Object.assign(existing, { id, provider, status: 'active', envelope, rotated_at: new Date() });
      else rows.push({ id: id!, org_id: orgId!, ref: ref!, provider: provider!, status: 'active', envelope: envelope!, created_at: new Date(), rotated_at: null });
      const r = rows.find((x) => x.org_id === orgId && x.ref === ref)!;
      return { rows: [r] };
    }
    if (sql.startsWith('INSERT INTO audit_log')) {
      audit.push({ action: /'([a-z_.]+)'/.exec(sql)![1]!, metadata: params[2] as string });
      return { rows: [] };
    }
    if (sql.includes('SET status = \'revoked\'')) {
      const r = rows.find((x) => x.org_id === params[0] && x.ref === params[1] && x.status === 'active');
      if (!r) return { rows: [] };
      Object.assign(r, { status: 'revoked', envelope: null });
      return { rows: [r] };
    }
    if (sql.includes('SELECT id, envelope FROM tenant_secrets')) {
      return { rows: rows.filter((x) => x.org_id === params[0] && x.ref === params[1] && x.status === 'active') };
    }
    if (sql.includes('SELECT ref, provider, status')) return { rows: rows.filter((x) => x.org_id === params[0]) };
    if (sql.includes('SELECT 1 FROM tenant_secrets')) return { rows: rows.filter((x) => x.org_id === params[0] && x.ref === params[1] && x.status === 'active').map(() => ({})) };
    throw new Error(`unexpected SQL: ${sql.slice(0, 60)}`);
  };
  const db = { withTenant: async (_ctx: unknown, fn: (c: { query: typeof query }) => unknown) => fn({ query }) } as unknown as DbService;
  return { db, rows, audit, log };
}

function setup() {
  const { db, rows, audit, log } = fakeDb();
  const store = new MemoryKeyStore();
  const kek = newLocalKek();
  const keys = new TenantKeyService(store, kek, testConfig(), Date.now);
  const svc = new ByokSecretsService(db, keys);
  const shred = new TenantShredService(store, kek, keys);
  return { svc, rows, audit, log, keys, shred, store };
}
const owner = (orgId = ORG_A): AuthUser => ({ userId: USER_1, orgId, role: 'owner', sessionId: 's1' });
const body = { ref: 'ref:acme/anthropic-key', provider: 'anthropic', secret: FAKE_KEY };

describe('ByokSecretsService', () => {
  it('stores only an envelope: the key is not in the row, the DTO, the audit log or any SQL text', async () => {
    const { svc, rows, audit, log } = setup();
    const dto = await svc.setKey(owner(), body);
    expect(dto).toEqual({ ref: 'ref:acme/anthropic-key', provider: 'anthropic', status: 'active', createdAt: expect.any(String), rotatedAt: null });
    expect(JSON.stringify(dto)).not.toContain('FAKE');
    expect(rows[0]!.envelope!.startsWith('ek1.1.')).toBe(true);
    expect(rows[0]!.envelope).not.toContain('FAKE');
    expect(JSON.stringify(audit)).not.toContain('FAKE');
    for (const l of log) expect(l.sql).not.toContain('FAKE'); // bound parameters only
  });

  it('the gateway path returns the key for the right org and ref', async () => {
    const { svc } = setup();
    await svc.setKey(owner(), body);
    expect(await svc.byokKey(ORG_A, body.ref)).toBe(FAKE_KEY);
    expect(await svc.byokKey(ORG_A, 'ref:acme/other-key')).toBeNull();
    expect(await svc.exists(ORG_A, body.ref)).toBe(true);
  });

  it('replacing a key (customer rotation) gives a new envelope and the new value', async () => {
    const { svc, rows } = setup();
    await svc.setKey(owner(), body);
    const first = rows[0]!.envelope;
    const dto = await svc.setKey(owner(), { ...body, secret: 'sk-ant-SECOND-FAKE-KEY-1111' });
    expect(dto.rotatedAt).not.toBeNull();
    expect(rows[0]!.envelope).not.toBe(first);
    expect(await svc.byokKey(ORG_A, body.ref)).toBe('sk-ant-SECOND-FAKE-KEY-1111');
  });

  it('an envelope copied into another org\'s row does not decrypt (AAD binds org and row id)', async () => {
    const { svc, rows } = setup();
    await svc.setKey(owner(ORG_A), body);
    await svc.setKey(owner(ORG_B), { ...body, secret: 'sk-ant-ORG-B-FAKE-KEY-2222' });
    rows.find((r) => r.org_id === ORG_B)!.envelope = rows.find((r) => r.org_id === ORG_A)!.envelope;
    expect(await svc.byokKey(ORG_B, body.ref)).toBeNull(); // fails closed, no plaintext of A
  });

  it('revoked keys are gone (envelope cleared) and resolve to null', async () => {
    const { svc, rows } = setup();
    await svc.setKey(owner(), body);
    const dto = await svc.revokeKey(owner(), { ref: body.ref });
    expect(dto.status).toBe('revoked');
    expect(rows[0]!.envelope).toBeNull();
    expect(await svc.byokKey(ORG_A, body.ref)).toBeNull();
    await expect(svc.revokeKey(owner(), { ref: body.ref })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('after the tenant is shredded the key can neither be read nor newly stored', async () => {
    const { svc, shred } = setup();
    await svc.setKey(owner(), body);
    await shred.shredTenant(ORG_A, ORG_A, USER_1);
    expect(await svc.byokKey(ORG_A, body.ref)).toBeNull();
    await expect(svc.setKey(owner(), body)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects bad input WITHOUT echoing the submitted secret', async () => {
    const { svc } = setup();
    for (const bad of [
      { ...body, secret: 'has space in it 12345' },
      { ...body, secret: 'short' },
      { ...body, ref: 'sk-ant-api03-FAKEFAKEFAKE0000' }, // a raw key pasted into the ref field
      { ...body, provider: 'nope' },
      { ...body, extra: 'x' },
    ]) {
      try {
        await svc.setKey(owner(), bad);
        throw new Error('should have been rejected');
      } catch (e) {
        expect(e).toBeInstanceOf(BadRequestException);
        const msg = (e as BadRequestException).message;
        expect(msg).not.toContain('FAKE');
        expect(msg).not.toContain('has space');
      }
    }
  });
});
