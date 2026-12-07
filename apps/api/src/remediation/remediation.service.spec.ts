import { createHash } from 'node:crypto';
import { RemediationService } from './remediation.service';
import type { ModeBGate, VerifyFixQueue } from './remediation.config';

// Unit tests of the service with a scripted database. The database-level guarantees (triggers, grants, RLS) are in
// tests-tenant-isolation/remediation-db.test.ts; here we prove the service refuses early and recomputes outcomes.

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PATCH = '33333333-3333-4333-8333-333333333333';
const SNAP = '44444444-4444-4444-8444-444444444444';
const FIND = '55555555-5555-4555-8555-555555555555';
const RUN = '66666666-6666-4666-8666-666666666666';
const owner = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's' } as never;
const member = { userId: USER, orgId: ORG, role: 'member', sessionId: 's' } as never;
const DIFF = '--- a/x.js\n+++ b/x.js\n@@ -1,1 +1,1 @@\n-a\n+b\n';
const HASH = createHash('sha256').update(DIFF).digest('hex');

function patchRow(over: Record<string, unknown> = {}) {
  return {
    id: PATCH, project_id: 'p', finding_id: FIND, snapshot_id: SNAP, origin: 'template', template_id: 'secret-to-env-js', state: 'proposed',
    delivery: 'zip_bundle', diff: DIFF, diff_sha256: HASH, files_touched: ['x.js'], additions: 1, deletions: 1, rationale: 'r', new_dependencies: [],
    validation_status: 'passed', validation: null, requires_extra_path_ack: false, failed_reason: null, created_by: USER,
    created_at: new Date(), applied_at: null, verified_at: null, rolled_back_at: null, ...over,
  };
}

type Handler = (sql: string, params: unknown[]) => { rows: unknown[] } | undefined;

/** Scripted client: every statement is recorded; `handler` answers the ones a test cares about. */
function make(handler: Handler, opts: { modeB?: boolean; queue?: VerifyFixQueue } = {}) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const client = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return handler(sql, params) ?? { rows: [] };
    }),
  };
  const db = { withTenant: jest.fn(async (_ctx: unknown, fn: (c: unknown) => unknown) => fn(client)) };
  const gate: ModeBGate = { allowedForOrg: jest.fn(async () => opts.modeB ?? false) };
  const queue: VerifyFixQueue = opts.queue ?? { enqueue: jest.fn(async () => undefined) };
  const files = { readFiles: jest.fn(async () => new Map<string, string | null>()) };
  const templates = { summaries: () => [], matching: () => [], get: () => undefined };
  const svc = new RemediationService(db as never, templates as never, files as never, {} as never, gate, queue);
  return { svc, calls, client, db, gate, queue, files };
}

const sel = (sql: string, t: string): boolean => sql.includes(t);
const updates = (calls: Array<{ sql: string; params: unknown[] }>) => calls.filter((c) => c.sql.startsWith('UPDATE remediation_patches'));
const inserts = (calls: Array<{ sql: string; params: unknown[] }>, table: string) => calls.filter((c) => c.sql.includes(`INSERT INTO ${table}`));

const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
});

describe('approval workflow', () => {
  const lockOnly = (row: Record<string, unknown>): Handler => (sql) => (sel(sql, 'FOR UPDATE') ? { rows: [patchRow(row)] } : sel(sql, 'FROM remediation_patches WHERE id') ? { rows: [patchRow(row)] } : undefined);
  const body = { reason: 'I read the whole diff', diffSha256: HASH, dependencyAck: false, extraPathAck: false };

  it('only an owner or admin may approve (member gets 403 before any database call)', async () => {
    const { svc, db } = make(lockOnly({}));
    await expect(svc.approve(member, PATCH, body)).rejects.toMatchObject({ status: 403 });
    expect(db.withTenant).not.toHaveBeenCalled();
  });

  it('accepts admin as an approver role', async () => {
    const { svc, calls } = make(lockOnly({}));
    await svc.approve({ ...(owner as object), role: 'admin' } as never, PATCH, body);
    expect(inserts(calls, 'remediation_approvals')[0]!.params).toContain('admin');
  });

  it('records the named human, role, reason and the diff hash, then moves to approved', async () => {
    const { svc, calls } = make(lockOnly({}));
    await svc.approve(owner, PATCH, body);
    const ins = inserts(calls, 'remediation_approvals')[0];
    expect(ins!.params).toEqual([ORG, PATCH, USER, 'owner', 'I read the whole diff', false, false, HASH]);
    expect(updates(calls)[0]!.params).toEqual([PATCH, 'approved', null]);
  });

  it('refuses when the diff changed since review (hash mismatch)', async () => {
    const { svc, calls } = make(lockOnly({}));
    await expect(svc.approve(owner, PATCH, { ...body, diffSha256: 'f'.repeat(64) })).rejects.toMatchObject({ status: 409 });
    expect(inserts(calls, 'remediation_approvals')).toHaveLength(0);
  });

  it('refuses to approve a patch that failed validation or is not proposed', async () => {
    await expect(make(lockOnly({ validation_status: 'failed', state: 'failed' })).svc.approve(owner, PATCH, body)).rejects.toMatchObject({ status: 409 });
    await expect(make(lockOnly({ state: 'approved' })).svc.approve(owner, PATCH, body)).rejects.toMatchObject({ status: 409 });
  });

  it('new dependency requires the explicit dependency confirmation (new dependency requires approval)', async () => {
    const dep = [{ ecosystem: 'npm', name: 'left-pad', version: '1.0.0', change: 'added' }];
    const m = make(lockOnly({ new_dependencies: dep }));
    await expect(m.svc.approve(owner, PATCH, body)).rejects.toMatchObject({ status: 400 });
    expect(inserts(m.calls, 'remediation_approvals')).toHaveLength(0);
    const m2 = make(lockOnly({ new_dependencies: dep }));
    await m2.svc.approve(owner, PATCH, { ...body, dependencyAck: true });
    expect(inserts(m2.calls, 'remediation_approvals')).toHaveLength(1);
  });

  it('sensitive-path patch requires the extra confirmation', async () => {
    const m = make(lockOnly({ requires_extra_path_ack: true }));
    await expect(m.svc.approve(owner, PATCH, body)).rejects.toMatchObject({ status: 400 });
  });

  it('apply without approval fails: only an approved patch can be marked applied, and no UPDATE is issued', async () => {
    const m = make(lockOnly({ state: 'proposed' }));
    await expect(m.svc.markApplied(owner, PATCH)).rejects.toMatchObject({ status: 409 });
    expect(updates(m.calls)).toHaveLength(0);
  });

  it('a pull-request patch cannot be marked applied by hand', async () => {
    const m = make(lockOnly({ state: 'approved', delivery: 'pull_request' }));
    await expect(m.svc.markApplied(owner, PATCH)).rejects.toMatchObject({ status: 400 });
  });

  it('a database refusal (trigger) surfaces as 409, not 500', async () => {
    const handler: Handler = (sql) => {
      if (sel(sql, 'FOR UPDATE')) return { rows: [patchRow({ state: 'approved' })] };
      if (sql.startsWith('UPDATE remediation_patches')) throw Object.assign(new Error('patch has no recorded human approval'), { code: '23514' });
      return undefined;
    };
    await expect(make(handler).svc.markApplied(owner, PATCH)).rejects.toMatchObject({ status: 409 });
  });

  it('reject records a rejection and fails the patch with a reason; rollback records the reason as an event', async () => {
    const m = make(lockOnly({}));
    await m.svc.reject(owner, PATCH, { reason: 'does not fit our design' });
    expect(inserts(m.calls, 'remediation_approvals')[0]!.sql).toContain("'rejected'");
    expect(updates(m.calls)[0]!.params).toEqual([PATCH, 'failed', 'Rejected by a reviewer.']);
    const r = make(lockOnly({ state: 'applied' }));
    await r.svc.rollback(owner, PATCH, { reason: 'broke staging build' });
    expect(inserts(r.calls, 'remediation_events')[0]!.params).toContain(JSON.stringify({ reason: 'broke staging build' }));
    expect(updates(r.calls)[0]!.params).toEqual([PATCH, 'rolled_back', null]);
  });

  it('rollback of a proposed patch is not a legal transition', async () => {
    await expect(make(lockOnly({ state: 'proposed' })).svc.rollback(owner, PATCH, { reason: 'changed my mind' })).rejects.toMatchObject({ status: 409 });
  });
});

describe('feature gates', () => {
  it('AI patches: 403 ai_disabled by default, before any database work', async () => {
    delete process.env.FEATURE_AI_ENABLED;
    const m = make(() => undefined);
    await expect(m.svc.proposeFromAi(owner, { findingId: FIND, delivery: 'zip_bundle' })).rejects.toMatchObject({ response: { code: 'ai_disabled' } });
    expect(m.db.withTenant).not.toHaveBeenCalled();
  });

  it('pull-request delivery: 403 until FEATURE_REMEDIATION_WRITE_ENABLED=true', async () => {
    delete process.env.FEATURE_REMEDIATION_WRITE_ENABLED;
    const m = make(() => undefined);
    await expect(m.svc.proposeFromTemplate(owner, { findingId: FIND, templateId: 'secret-to-env-js', params: {}, delivery: 'pull_request' })).rejects.toMatchObject({ response: { code: 'remediation_write_disabled' } });
    expect(m.db.withTenant).not.toHaveBeenCalled();
    await expect(m.svc.markAppliedBySystem(ORG, PATCH)).rejects.toMatchObject({ response: { code: 'remediation_write_disabled' } });
  });

  it('status reports every gate as off by default', () => {
    for (const k of ['FEATURE_AI_ENABLED', 'FEATURE_MODE_B_ENABLED', 'FEATURE_REMEDIATION_WRITE_ENABLED']) delete process.env[k];
    expect(make(() => undefined).svc.status()).toMatchObject({ aiPatchesEnabled: false, modeBEnabled: false, remediationWriteEnabled: false });
  });
});

describe('verification request (Mode B gate G4)', () => {
  const applied: Handler = (sql) => (sel(sql, 'FOR UPDATE') ? { rows: [patchRow({ state: 'applied' })] } : undefined);

  it('tests run only when the flag AND the org gate both allow it', async () => {
    process.env.FEATURE_MODE_B_ENABLED = 'true';
    const yes = make(applied, { modeB: true });
    expect(await yes.svc.requestVerification(owner, PATCH)).toEqual({ queued: true, testsWillRun: true });
    expect(yes.queue.enqueue).toHaveBeenCalledWith({ patchId: PATCH, orgId: ORG, snapshotId: SNAP, modeB: true });

    const noOrg = make(applied, { modeB: false });
    expect((await noOrg.svc.requestVerification(owner, PATCH)).testsWillRun).toBe(false);

    delete process.env.FEATURE_MODE_B_ENABLED;
    const noFlag = make(applied, { modeB: true });
    expect((await noFlag.svc.requestVerification(owner, PATCH)).testsWillRun).toBe(false);
    expect(noFlag.queue.enqueue).toHaveBeenCalledWith({ patchId: PATCH, orgId: ORG, snapshotId: SNAP, modeB: false });
  });

  it('only an applied patch can be verified', async () => {
    const m = make((sql) => (sel(sql, 'FOR UPDATE') ? { rows: [patchRow({ state: 'approved' })] } : undefined));
    await expect(m.svc.requestVerification(owner, PATCH)).rejects.toMatchObject({ status: 409 });
    expect(m.queue.enqueue).not.toHaveBeenCalled();
  });
});

describe('recordVerification recomputes the outcome from facts', () => {
  const base = { patchId: PATCH, rescanRunId: RUN, rescanCompleted: true, findingPresent: false, newFindingsCount: 0, testsStatus: 'passed' as const, testsTotal: 12, testsFailed: 0, baselineTestsPassed: true, modeBUsed: true, sandboxRunId: RUN };
  const applied: Handler = (sql) => (sel(sql, 'FOR UPDATE') ? { rows: [patchRow({ state: 'applied' })] } : sel(sql, 'RETURNING id') ? { rows: [{ id: RUN }] } : undefined);
  const evidenceKinds = (calls: Array<{ sql: string; params: unknown[] }>) => inserts(calls, 'remediation_verification_evidence').map((c) => c.params[3]);

  beforeEach(() => {
    process.env.FEATURE_MODE_B_ENABLED = 'true';
  });

  it('fix works => verified, with all four evidence rows', async () => {
    const m = make(applied, { modeB: true });
    expect(await m.svc.recordVerification(ORG, base, SNAP)).toEqual({ outcome: 'verified', state: 'verified' });
    expect(evidenceKinds(m.calls)).toEqual(['rescan', 'finding_absent', 'no_new_findings', 'tests']);
    expect(updates(m.calls)[0]!.params).toEqual([PATCH, 'verified', null]);
  });

  it('fix does not remove the finding => not verified (failed)', async () => {
    const m = make(applied, { modeB: true });
    expect(await m.svc.recordVerification(ORG, { ...base, findingPresent: true }, SNAP)).toEqual({ outcome: 'finding_remains', state: 'failed' });
    expect(evidenceKinds(m.calls)).not.toContain('finding_absent');
  });

  it('fix breaks tests => regressed (failed); an already-red baseline is not a regression', async () => {
    const m = make(applied, { modeB: true });
    expect(await m.svc.recordVerification(ORG, { ...base, testsStatus: 'failed', testsFailed: 2 }, SNAP)).toEqual({ outcome: 'regressed', state: 'failed' });
    const m2 = make(applied, { modeB: true });
    expect(await m2.svc.recordVerification(ORG, { ...base, testsStatus: 'failed', testsFailed: 2, baselineTestsPassed: false }, SNAP)).toEqual({ outcome: 'fix_applied', state: 'applied' });
  });

  it('fix introduces a new finding => new_findings (failed)', async () => {
    const m = make(applied, { modeB: true });
    expect(await m.svc.recordVerification(ORG, { ...base, newFindingsCount: 1 }, SNAP)).toEqual({ outcome: 'new_findings', state: 'failed' });
  });

  it('tests absent => fix_applied, the patch stays applied, never verified', async () => {
    const m = make(applied, { modeB: true });
    const r = await m.svc.recordVerification(ORG, { ...base, testsStatus: 'not_run', testsTotal: null, testsFailed: null, modeBUsed: false }, SNAP);
    expect(r).toEqual({ outcome: 'fix_applied', state: 'applied' });
    expect(updates(m.calls)).toHaveLength(0);
    expect(evidenceKinds(m.calls)).not.toContain('tests');
  });

  it('"passed" with zero tests is not a pass', async () => {
    const m = make(applied, { modeB: true });
    expect((await m.svc.recordVerification(ORG, { ...base, testsTotal: 0 }, SNAP)).outcome).toBe('fix_applied');
  });

  it('a worker claim of passing tests is downgraded when Mode B is not currently allowed for the org', async () => {
    const m = make(applied, { modeB: false });
    expect((await m.svc.recordVerification(ORG, base, SNAP)).outcome).toBe('fix_applied');
    delete process.env.FEATURE_MODE_B_ENABLED;
    const m2 = make(applied, { modeB: true });
    expect((await m2.svc.recordVerification(ORG, base, SNAP)).outcome).toBe('fix_applied');
  });

  it('an incomplete re-scan claims nothing (error, no rescan evidence)', async () => {
    const m = make(applied, { modeB: true });
    const r = await m.svc.recordVerification(ORG, { ...base, rescanCompleted: false, rescanRunId: null }, SNAP);
    expect(r).toEqual({ outcome: 'error', state: 'applied' });
    expect(evidenceKinds(m.calls)).not.toContain('rescan');
  });

  it('does not touch finding status: no statement writes to findings', async () => {
    const m = make(applied, { modeB: true });
    await m.svc.recordVerification(ORG, base, SNAP);
    expect(m.calls.some((c) => /UPDATE\s+findings|INSERT INTO\s+finding_events/i.test(c.sql))).toBe(false);
  });

  it('a token bound to another snapshot is refused', async () => {
    const m = make(applied, { modeB: true });
    await expect(m.svc.recordVerification(ORG, base, '99999999-9999-4999-8999-999999999999')).rejects.toMatchObject({ status: 403 });
    expect(inserts(m.calls, 'remediation_verifications')).toHaveLength(0);
  });

  it('only an applied patch accepts a result', async () => {
    const m = make((sql) => (sel(sql, 'FOR UPDATE') ? { rows: [patchRow({ state: 'verified' })] } : undefined), { modeB: true });
    await expect(m.svc.recordVerification(ORG, base, SNAP)).rejects.toMatchObject({ status: 409 });
  });
});

describe('job spec for the worker', () => {
  it('refuses a token bound to a different snapshot', async () => {
    const m = make((sql) => (sel(sql, 'FOR UPDATE') ? { rows: [patchRow({ state: 'applied' })] } : undefined));
    await expect(m.svc.getJobSpec(ORG, PATCH, '99999999-9999-4999-8999-999999999999')).rejects.toMatchObject({ status: 403 });
  });
  it('returns patched file CONTENT (the worker never parses diffs) and the baseline fingerprints', async () => {
    const handler: Handler = (sql) => {
      if (sel(sql, 'FOR UPDATE')) return { rows: [patchRow({ state: 'applied' })] };
      if (sel(sql, 'JOIN snapshots')) return { rows: [{ fingerprint: 'a'.repeat(64), module_id: '01', project_id: 'p', object_key: 'k' }] };
      if (sel(sql, 'SELECT fingerprint FROM findings')) return { rows: [{ fingerprint: 'a'.repeat(64) }, { fingerprint: 'b'.repeat(64) }] };
      return undefined;
    };
    const m = make(handler);
    m.files.readFiles.mockResolvedValue(new Map([['x.js', 'a\n']]));
    const spec = await m.svc.getJobSpec(ORG, PATCH, SNAP);
    expect(spec.files).toEqual([{ path: 'x.js', content: 'b\n' }]);
    expect(spec.moduleIds.sort()).toEqual(['01', '06']);
    expect(spec.baselineFingerprints).toHaveLength(2);
  });
});

describe('efficacy metrics', () => {
  it('reports null percentages (never 0%) when nothing was decided, and counts fix_applied separately', async () => {
    const m = make((sql) => (sel(sql, 'WITH latest') ? { rows: [{ decided: '0', verified: '0', regressed: '0', fix_applied: '3' }] } : undefined));
    const r = await m.svc.efficacy(owner);
    expect(r.allTime).toMatchObject({ verifiedPercent: null, regressionPercent: null, fixAppliedUnverified: 3 });
  });
  it('computes verified and regression percent over decided patches only', async () => {
    const m = make((sql) => (sel(sql, 'WITH latest') ? { rows: [{ decided: '8', verified: '6', regressed: '1', fix_applied: '2' }] } : undefined));
    const r = await m.svc.efficacy(owner);
    expect(r.last90Days).toMatchObject({ verifiedPercent: 75, regressionPercent: 12.5, patchesVerifiedOrFailed: 8 });
  });
});

describe('ZIP delivery', () => {
  it('refuses to bundle a patch that is not approved', async () => {
    const m = make((sql) => (sel(sql, 'JOIN findings') ? { rows: [{ ...patchRow({ state: 'proposed' }), finding_title: 'T' }] } : undefined));
    await expect(m.svc.bundle(owner, [PATCH])).rejects.toMatchObject({ status: 409 });
  });
  it('bundles an approved patch into a zip containing the diff', async () => {
    const m = make((sql) => (sel(sql, 'JOIN findings') ? { rows: [{ ...patchRow({ state: 'approved' }), finding_title: 'T' }] } : undefined));
    const { zip, fileName } = await m.svc.bundle(owner, [PATCH]);
    expect(fileName).toMatch(/^audit-fixes-[0-9a-f]{8}\.zip$/);
    expect(zip.subarray(0, 4).toString('hex')).toBe('504b0304'); // local file header magic
    expect(zip.includes(Buffer.from(DIFF))).toBe(true);
  });
  it('rejects an empty or oversized id list', async () => {
    const m = make(() => undefined);
    await expect(m.svc.bundle(owner, [])).rejects.toMatchObject({ status: 400 });
    await expect(m.svc.bundle(owner, Array.from({ length: 21 }, () => PATCH))).rejects.toMatchObject({ status: 400 });
  });
});
