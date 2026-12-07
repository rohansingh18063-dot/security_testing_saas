import { STANDARD_TERMS_VERSION } from '@audit/shared';
import { AiSettingsService } from '../llm/ai-settings.service';
import { ORG_A, testConfig } from '../llm/testing/fixtures';
import { AiPolicyAdapter } from './ai-policy.adapter';
import { AiTriageHook } from './ai-triage.hook';

const AUDIT = '44444444-4444-4444-8444-444444444444';

type Row = Record<string, unknown>;
/** Fake DbService.withTenant: records every query so we can assert bound params. */
function makeDb(settings: Row | undefined, acceptance?: Row, legacy?: Row) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM org_ai_settings')) return { rows: settings ? [settings] : [] };
      if (sql.includes('FROM llm_policy_acceptances')) return { rows: acceptance ? [acceptance] : [] };
      if (sql.includes('FROM org_policies')) return { rows: legacy ? [legacy] : [] };
      return { rows: [] };
    }),
  };
  const db = { withTenant: jest.fn(async (_t: unknown, fn: (c: unknown) => unknown) => fn(client)) };
  return { db, queries };
}
const row = (over: Row = {}): Row => ({
  ai_enabled: true,
  policy_tier: 'zdr_only',
  per_audit_tokens: '1000',
  monthly_tokens: '1000',
  per_audit_cost_micros: '1000',
  monthly_cost_micros: '1000',
  debug_retention_enabled: false,
  debug_retention_expires_at: null,
  byok_key_ref: null,
  ...over,
});
const make = (settings: Row | undefined, opts: { acceptance?: Row; legacy?: Row; config?: ReturnType<typeof testConfig> | null } = {}) => {
  const { db, queries } = makeDb(settings, opts.acceptance, opts.legacy);
  const config = opts.config === undefined ? testConfig() : opts.config;
  const svc = new AiSettingsService(db as never, config);
  return { adapter: new AiPolicyAdapter(svc, config), db, queries };
};

describe('AiPolicyAdapter (AI_POLICY_PORT binding)', () => {
  const OLD = process.env.FEATURE_AI_ENABLED;
  beforeEach(() => {
    process.env.FEATURE_AI_ENABLED = 'true';
  });
  afterAll(() => {
    if (OLD === undefined) delete process.env.FEATURE_AI_ENABLED;
    else process.env.FEATURE_AI_ENABLED = OLD;
  });
  const allowed = (a: AiPolicyAdapter) => a.isAiAllowed({} as never, ORG_A);

  it('org opted in on zdr_only with a usable provider: allowed', async () => {
    expect(await allowed(make(row()).adapter)).toBe(true);
  });

  it('org opt-in off, or no settings row yet (restrictive default): not allowed', async () => {
    expect(await allowed(make(row({ ai_enabled: false })).adapter)).toBe(false);
    expect(await allowed(make(undefined).adapter)).toBe(false);
  });

  it('legacy org_policies.llm_policy = disabled: not allowed', async () => {
    expect(await allowed(make(row(), { legacy: { llm_policy: 'disabled' } }).adapter)).toBe(false);
  });

  it('standard tier needs a current acceptance; byok needs a key ref', async () => {
    expect(await allowed(make(row({ policy_tier: 'standard' })).adapter)).toBe(false);
    const acc = { accepted_by: ORG_A, accepted_at: new Date(), terms_version: STANDARD_TERMS_VERSION };
    expect(await allowed(make(row({ policy_tier: 'standard' }), { acceptance: acc }).adapter)).toBe(true);
    expect(await allowed(make(row({ policy_tier: 'byok' })).adapter)).toBe(false);
  });

  it('feature flag off or config missing: not allowed and the database is never read', async () => {
    process.env.FEATURE_AI_ENABLED = 'false';
    const off = make(row());
    expect(await allowed(off.adapter)).toBe(false);
    expect(off.db.withTenant).not.toHaveBeenCalled();
    process.env.FEATURE_AI_ENABLED = 'true';
    const noCfg = make(row(), { config: null });
    expect(await allowed(noCfg.adapter)).toBe(false);
    expect(noCfg.db.withTenant).not.toHaveBeenCalled();
  });

  it('fails closed when the read throws', async () => {
    const { adapter, db } = make(row());
    db.withTenant.mockRejectedValueOnce(new Error('db down'));
    expect(await allowed(adapter)).toBe(false);
  });

  it('reads through withTenant for the org with bound parameters only (no interpolation)', async () => {
    const { adapter, db, queries } = make(row());
    await allowed(adapter);
    expect(db.withTenant).toHaveBeenCalledWith(expect.objectContaining({ orgId: ORG_A }), expect.any(Function));
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) {
      expect(q.params).toEqual([ORG_A]);
      expect(q.sql).toContain('$1');
      expect(q.sql).not.toContain(ORG_A);
    }
  });

  it('is read-only: no write statements are issued', async () => {
    const { adapter, queries } = make(row());
    await allowed(adapter);
    expect(queries.every((q) => /^\s*SELECT/i.test(q.sql))).toBe(true);
  });
});

describe('AiTriageHook with the real adapter: AI off for the org enqueues nothing', () => {
  const OLD = process.env.FEATURE_AI_ENABLED;
  afterAll(() => {
    if (OLD === undefined) delete process.env.FEATURE_AI_ENABLED;
    else process.env.FEATURE_AI_ENABLED = OLD;
  });
  const run = async (settings: Row | undefined) => {
    process.env.FEATURE_AI_ENABLED = 'true';
    const repo = { insertRun: jest.fn(async () => undefined) };
    const producer = { enqueue: jest.fn(async () => undefined) };
    const hook = new AiTriageHook({ register: jest.fn() } as never, repo as never, producer as never, make(settings).adapter);
    await hook.run({ client: {} as never, orgId: ORG_A, auditId: AUDIT, projectId: 'p', snapshotId: 's', finalStatus: 'completed' });
    return { repo, producer };
  };

  it('org AI off: no job, a skipped/policy_blocked state row only', async () => {
    const { repo, producer } = await run(row({ ai_enabled: false }));
    expect(producer.enqueue).not.toHaveBeenCalled();
    expect(repo.insertRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ state: 'skipped', reasonCode: 'policy_blocked' }));
  });

  it('org AI on: the job is enqueued once', async () => {
    const { repo, producer } = await run(row());
    expect(producer.enqueue).toHaveBeenCalledWith({ orgId: ORG_A, auditId: AUDIT });
    expect(repo.insertRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ state: 'queued' }));
  });
});
