import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../auth';
import type { DbService } from '../db/db.service';
import { bucketForRegion, queueNameForRegion, servedHere } from './region-router';
import { loadResidencyConfig, parseRegionMap } from './residency.config';
import type { ResidencyConfig } from './residency.config';
import { ResidencyGuard } from './residency.guard';
import { ResidencyService } from './residency.service';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '33333333-3333-4333-8333-333333333333';
const USER_1 = '22222222-2222-4222-8222-222222222222';
const owner = (orgId = ORG_A): AuthUser => ({ userId: USER_1, orgId, role: 'owner', sessionId: 's1' });

const cfg = (over: Partial<ResidencyConfig> = {}): ResidencyConfig => ({
  deploymentRegion: 'eu',
  enabledRegions: ['eu', 'us'],
  defaultRegion: 'eu',
  enforcement: 'recorded_only',
  storageBuckets: new Map([['eu', 'audit-eu'], ['us', 'audit-us']]),
  queueMode: 'cell',
  ...over,
});

/** Fake of the three SQL shapes the service uses; models the WHERE locked_at IS NULL and the lock-on-first-data upsert. */
function fakeDb() {
  const rows = new Map<string, { region: string; locked_at: Date | null }>();
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.startsWith('INSERT INTO audit_log')) return { rows: [] };
    if (sql.startsWith('SELECT region, locked_at')) {
      const r = rows.get(params[0] as string);
      return { rows: r ? [r] : [] };
    }
    if (sql.includes('INSERT INTO org_residency') && sql.includes('locked_at, set_by')) {
      const [orgId, region] = params as string[];
      const ex = rows.get(orgId!);
      if (ex) ex.locked_at = ex.locked_at ?? new Date();
      else rows.set(orgId!, { region: region!, locked_at: new Date() });
      return { rows: [rows.get(orgId!)] };
    }
    if (sql.includes('INSERT INTO org_residency')) {
      const [orgId, region] = params as string[];
      const ex = rows.get(orgId!);
      if (ex && ex.locked_at) return { rows: [] };
      rows.set(orgId!, { region: region!, locked_at: null });
      return { rows: [rows.get(orgId!)] };
    }
    throw new Error('unexpected SQL');
  };
  return { rows, db: { withTenant: async (_c: unknown, fn: (c: { query: typeof query }) => unknown) => fn({ query }) } as unknown as DbService };
}

describe('ResidencyService', () => {
  it('an org that never chose gets the default, labelled as default (nothing recorded)', async () => {
    const { db } = fakeDb();
    const dto = await new ResidencyService(db, cfg()).get(owner());
    expect(dto).toMatchObject({ region: 'eu', source: 'default', lockedAt: null, enforcement: 'recorded_only', deploymentRegion: 'eu' });
  });

  it('owner can choose and change the region until it is locked; then 409', async () => {
    const { db } = fakeDb();
    const svc = new ResidencyService(db, cfg());
    expect((await svc.setRegion(owner(), { region: 'us' })).region).toBe('us');
    expect((await svc.setRegion(owner(), { region: 'eu' })).region).toBe('eu');
    expect(await svc.lockRegion(ORG_A)).toBe('eu');
    await expect(svc.setRegion(owner(), { region: 'us' })).rejects.toBeInstanceOf(ConflictException);
    expect((await svc.get(owner())).lockedAt).not.toBeNull();
  });

  it('locking an org that never chose records the DEFAULT region and locks it (idempotent)', async () => {
    const { db, rows } = fakeDb();
    const svc = new ResidencyService(db, cfg({ defaultRegion: 'us' }));
    expect(await svc.lockRegion(ORG_B)).toBe('us');
    expect(await svc.lockRegion(ORG_B)).toBe('us');
    expect(rows.get(ORG_B)!.locked_at).not.toBeNull();
  });

  it('rejects unknown regions and malformed bodies', async () => {
    const { db } = fakeDb();
    const svc = new ResidencyService(db, cfg());
    await expect(svc.setRegion(owner(), { region: 'mars' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.setRegion(owner(), { region: 'EU' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.setRegion(owner(), { region: 'eu', extra: 1 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('under enforcement an org cannot pick another cell\'s region from the app (no self-lockout)', async () => {
    const { db } = fakeDb();
    const svc = new ResidencyService(db, cfg({ enforcement: 'enforced' }));
    await expect(svc.setRegion(owner(), { region: 'us' })).rejects.toBeInstanceOf(BadRequestException);
    expect((await svc.setRegion(owner(), { region: 'eu' })).region).toBe('eu');
  });

  it('assertServedHere: no-op when record_only; refuses a foreign-region org when enforced', async () => {
    const { db } = fakeDb();
    await db.withTenant({ orgId: ORG_B, userId: USER_1 }, async () => undefined);
    const rec = new ResidencyService(db, cfg({ enforcement: 'recorded_only' }));
    await rec.setRegion(owner(ORG_B), { region: 'us' });
    await expect(rec.assertServedHere(ORG_B)).resolves.toBeUndefined();

    const enf = new ResidencyService(db, cfg({ enforcement: 'enforced' })); // same stored rows: ORG_B is 'us', cell is 'eu'
    await expect(enf.assertServedHere(ORG_B)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(enf.assertServedHere(ORG_A)).resolves.toBeUndefined(); // default region = eu
  });
});

describe('ResidencyGuard', () => {
  const ctx = (user?: AuthUser) => ({ switchToHttp: () => ({ getRequest: () => ({ authUser: user }) }) }) as never;

  it('is a no-op while record_only', async () => {
    const { db } = fakeDb();
    expect(await new ResidencyGuard(new ResidencyService(db, cfg())).canActivate(ctx(owner()))).toBe(true);
  });

  it('enforced: allows the home region, refuses others, and fails closed if SessionGuard did not run first', async () => {
    const { db } = fakeDb();
    const seed = new ResidencyService(db, cfg());
    await seed.setRegion(owner(ORG_B), { region: 'us' });
    const guard = new ResidencyGuard(new ResidencyService(db, cfg({ enforcement: 'enforced' })));
    expect(await guard.canActivate(ctx(owner(ORG_A)))).toBe(true);
    await expect(guard.canActivate(ctx(owner(ORG_B)))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(ctx(undefined))).rejects.toThrow();
  });
});

describe('region routing (pure, fails closed)', () => {
  it('maps region to bucket; unknown or unconfigured regions throw instead of falling back', () => {
    expect(bucketForRegion(cfg(), 'us')).toBe('audit-us');
    expect(() => bucketForRegion(cfg(), 'ap')).toThrow(); // not enabled
    expect(() => bucketForRegion(cfg({ storageBuckets: new Map([['eu', 'audit-eu']]) }), 'us')).toThrow(/no storage bucket/);
  });

  it('queue names: unchanged in cell mode, region-suffixed in suffix mode, bad names refused', () => {
    expect(queueNameForRegion(cfg(), 'ai-triage', 'eu')).toBe('ai-triage');
    expect(queueNameForRegion(cfg({ queueMode: 'suffix' }), 'ai-triage', 'us')).toBe('ai-triage.us');
    expect(() => queueNameForRegion(cfg(), 'bad name', 'eu')).toThrow();
    expect(servedHere(cfg(), 'eu')).toBe(true);
    expect(servedHere(cfg(), 'us')).toBe(false);
  });
});

describe('loadResidencyConfig', () => {
  it('requires DEPLOYMENT_REGION and defaults the rest from it', () => {
    expect(() => loadResidencyConfig({} as NodeJS.ProcessEnv)).toThrow(/DEPLOYMENT_REGION/);
    const c = loadResidencyConfig({ DEPLOYMENT_REGION: 'eu' } as NodeJS.ProcessEnv);
    expect(c).toMatchObject({ deploymentRegion: 'eu', enabledRegions: ['eu'], defaultRegion: 'eu', enforcement: 'recorded_only', queueMode: 'cell' });
  });

  it('enforcement is opt-in and exact', () => {
    expect(loadResidencyConfig({ DEPLOYMENT_REGION: 'eu', RESIDENCY_ENFORCEMENT: 'enforce' } as NodeJS.ProcessEnv).enforcement).toBe('enforced');
    expect(() => loadResidencyConfig({ DEPLOYMENT_REGION: 'eu', RESIDENCY_ENFORCEMENT: 'true' } as NodeJS.ProcessEnv)).toThrow(/RESIDENCY_ENFORCEMENT/);
  });

  it('validates region lists and bucket maps', () => {
    expect(() => loadResidencyConfig({ DEPLOYMENT_REGION: 'eu', DATA_REGIONS_ENABLED: 'us' } as NodeJS.ProcessEnv)).toThrow(/include DEPLOYMENT_REGION/);
    expect(() => loadResidencyConfig({ DEPLOYMENT_REGION: 'eu', REGION_STORAGE_BUCKETS: 'us=b-us' } as NodeJS.ProcessEnv)).toThrow(/not enabled/);
    expect(() => loadResidencyConfig({ DEPLOYMENT_REGION: 'eu', REGION_STORAGE_BUCKETS: 'eu=Bad_Bucket' } as NodeJS.ProcessEnv)).toThrow(/invalid bucket/);
    expect(() => parseRegionMap('eu=a,eu=b', 'X')).toThrow(/X/);
    expect(parseRegionMap('eu=a, us=b', 'X').get('us')).toBe('b');
  });
});
