/**
 * Test helpers shared by the rbac and sso specs. Test-only: nothing in production code imports this file.
 * No real database, no network. `fakeDb` routes each SQL string to a canned reply by regex (first match wins)
 * and records every call so a test can assert on statements and BOUND PARAMETERS.
 */
export type Reply = { rows: unknown[]; rowCount?: number };
export type ReplyFn = (params: unknown[]) => Reply | Error;
export type Route = [RegExp, Reply | ReplyFn];

export type RecordedCall = { sql: string; params: unknown[] };

export function fakeDb(routes: Route[]) {
  const calls: RecordedCall[] = [];
  const client = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      for (const [re, reply] of routes) {
        if (!re.test(sql)) continue;
        const r = typeof reply === 'function' ? reply(params) : reply;
        if (r instanceof Error) throw r;
        return { rowCount: r.rows.length, ...r };
      }
      return { rows: [], rowCount: 0 };
    }),
  };
  const db = {
    withTenant: jest.fn(async (_ctx: unknown, fn: (c: typeof client) => unknown) => fn(client)),
    withoutTenant: jest.fn(async (fn: (c: typeof client) => unknown) => fn(client)),
  };
  return { db, client, calls };
}

/** Error shaped like a pg error: `message` is what the SQL function raised, `code` the SQLSTATE. */
export function pgError(message: string, code?: string): Error {
  return Object.assign(new Error(message), { code });
}

export const ORG = '11111111-1111-4111-8111-111111111111';
export const OWNER = '22222222-2222-4222-8222-222222222222';
export const OWNER2 = '22222222-2222-4222-8222-222222222223';
export const ADMIN = '33333333-3333-4333-8333-333333333333';
export const MEMBER = '44444444-4444-4444-8444-444444444444';
export const ROLE_ADMIN = '55555555-5555-4555-8555-555555555555';
export const ROLE_VIEWER = '55555555-5555-4555-8555-555555555556';

/** Fake 32-byte key (obviously not a secret). */
export const FAKE_KEY = Buffer.alloc(32, 7);
export const FAKE_KEY_B64 = FAKE_KEY.toString('base64');
