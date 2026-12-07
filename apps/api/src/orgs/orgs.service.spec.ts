import { OrgsService } from './orgs.service';
import type { AuthUser } from '../auth';

const user: AuthUser = { userId: 'u1', orgId: 'o1', role: 'owner', sessionId: 's1' };

// Fake DbService: runs the callback with a client whose query() answers from a script keyed by SQL text.
function makeDb() {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('FROM organizations')) return { rows: [{ id: 'o1', name: 'Acme' }] };
    if (sql.includes('org_member_directory')) {
      return {
        rows: [
          { user_id: 'u1', email: 'a@example.test', role: 'owner' },
          { user_id: 'u2', email: 'b@example.test', role: 'member' },
        ],
      };
    }
    if (sql.includes('auth_get_user_public')) return { rows: [{ user_id: 'u1', email: 'a@example.test' }] };
    return { rows: [] };
  });
  const client = { query };
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn(client));
  const withoutTenant = jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn(client));
  return { db: { withTenant, withoutTenant }, query, withTenant, withoutTenant };
}

describe('OrgsService', () => {
  it('getMe reads tenant data with withTenant and the caller org/user ids', async () => {
    const m = makeDb();
    const svc = new OrgsService(m.db as never);
    const me = await svc.getMe(user);
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: 'o1', userId: 'u1' }, expect.any(Function));
    expect(me).toEqual({ user: { id: 'u1', email: 'a@example.test' }, org: { id: 'o1', name: 'Acme' }, role: 'owner' });
  });

  it('never queries tenant tables through withoutTenant', async () => {
    const m = makeDb();
    const svc = new OrgsService(m.db as never);
    await svc.getMe(user);
    await svc.getOrg(user);
    // Only getMe uses withoutTenant (the auth_* email lookup); getOrg stays fully inside withTenant.
    expect(m.withoutTenant).toHaveBeenCalledTimes(1);
    const tenantSql = m.query.mock.calls
      .map((c) => c[0] as string)
      .filter((s) => s.includes('organizations') || s.includes('org_member_directory'));
    expect(tenantSql.length).toBe(3); // me: org; org: org + directory
    expect(m.withTenant).toHaveBeenCalledTimes(2);
  });

  it('getOrg returns every member with email, via org_member_directory inside withTenant', async () => {
    const m = makeDb();
    const svc = new OrgsService(m.db as never);
    const org = await svc.getOrg(user);
    expect(org.members).toEqual([
      { userId: 'u1', email: 'a@example.test', role: 'owner' },
      { userId: 'u2', email: 'b@example.test', role: 'member' },
    ]);
    expect(m.withoutTenant).not.toHaveBeenCalled();
    expect(m.query).toHaveBeenCalledWith(expect.stringContaining('org_member_directory'), ['o1']);
  });
});
