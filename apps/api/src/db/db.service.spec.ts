// Jest (matches apps/api). pg is mocked: no database is touched.
const queries: Array<{ text: string; values?: unknown[] }> = [];
const release = jest.fn();
let failOn: string | null = null;

const client = {
  query: jest.fn(async (text: string, values?: unknown[]) => {
    queries.push({ text, values });
    if (failOn && text.startsWith(failOn)) throw new Error('boom');
    return { rows: [] };
  }),
  release,
};
const end = jest.fn(async () => undefined);

jest.mock('pg', () => ({
  Pool: jest.fn().mockImplementation(() => ({
    connect: jest.fn(async () => client),
    on: jest.fn(),
    end,
  })),
}));

import { DbService } from './db.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';

describe('DbService', () => {
  let svc: DbService;

  beforeEach(() => {
    process.env.DATABASE_URL = 'postgres://audit_app:fake@localhost:5432/audit';
    queries.length = 0;
    failOn = null;
    release.mockClear();
    end.mockClear();
    svc = new DbService();
  });

  it('sets both GUCs transaction-locally via bound parameters, then commits', async () => {
    await svc.withTenant({ orgId: ORG, userId: USER }, async () => 'ok');
    const texts = queries.map((q) => q.text);
    expect(texts[0]).toBe('BEGIN');
    expect(texts[texts.length - 1]).toBe('COMMIT');
    const guc = queries[1]!;
    expect(guc.text).toContain('set_config($1, $2, true)');
    expect(guc.values).toEqual(['app.current_org_id', ORG, 'app.current_user_id', USER]);
    // IDs are never interpolated into SQL text.
    expect(guc.text).not.toContain(ORG);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rolls back, rethrows and releases the client when fn throws', async () => {
    await expect(
      svc.withTenant({ orgId: ORG, userId: USER }, async () => {
        throw new Error('fn failed');
      }),
    ).rejects.toThrow('fn failed');
    const texts = queries.map((q) => q.text);
    expect(texts).toContain('ROLLBACK');
    expect(texts).not.toContain('COMMIT');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rolls back and releases when GUC setup fails', async () => {
    failOn = 'SELECT set_config';
    await expect(svc.withTenant({ orgId: ORG, userId: USER }, async () => 1)).rejects.toThrow('boom');
    expect(queries.map((q) => q.text)).toContain('ROLLBACK');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rejects non-UUID ids before touching the pool', async () => {
    await expect(
      svc.withTenant({ orgId: "x'; DROP TABLE users;--", userId: USER }, async () => 1),
    ).rejects.toThrow('orgId must be a UUID');
    await expect(svc.withTenant({ orgId: ORG, userId: 'nope' }, async () => 1)).rejects.toThrow(
      'userId must be a UUID',
    );
    expect(queries).toHaveLength(0);
    expect(release).not.toHaveBeenCalled();
  });

  it('withoutTenant sets no GUCs and still commits and releases', async () => {
    await svc.withoutTenant(async (c) => {
      await c.query('SELECT 1');
    });
    const texts = queries.map((q) => q.text);
    expect(texts).toEqual(['BEGIN', 'SELECT 1', 'COMMIT']);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('ends the pool on module destroy', async () => {
    await svc.onModuleDestroy();
    expect(end).toHaveBeenCalledTimes(1);
  });
});
