import { BadRequestException, ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { GithubApiError } from './github-app.client';
import { GithubInternalController } from './github-internal.controller';
import { GithubInternalService } from './github-internal.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const OTHER_PROJECT = '33333333-3333-4333-8333-333333333333';
const SNAPSHOT = '44444444-4444-4444-8444-444444444444';
const SHA = 'a'.repeat(40);
const FAKE_TOKEN = 'ghs_FAKE_clone_token_for_tests_only_0123456789';

const target = {
  projectId: PROJECT,
  installationRowId: '55555555-5555-4555-8555-555555555555',
  installationId: '42',
  githubRepoId: '777',
  repoFullName: 'octo/repo',
  repoDefaultBranch: 'main',
  trackedBranch: 'main',
  suspended: false,
};

/** Scripted fake DbService. `snapshotExists` / `dupAudit` flip the idempotency lookups. */
function makeDb(state: { projectSource?: string | null; snapshotExists?: boolean; dupAudit?: boolean } = {}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('FROM projects WHERE id = $1')) {
      return state.projectSource === null
        ? { rows: [] }
        : { rows: [{ id: PROJECT, source_type: state.projectSource ?? 'github', default_branch: 'main' }] };
    }
    if (sql.includes('FROM snapshots')) return { rows: state.snapshotExists ? [{ id: SNAPSHOT }] : [] };
    if (sql.includes('INSERT INTO snapshots')) return { rows: [{ id: SNAPSHOT }] };
    if (sql.includes('FROM audit_log')) return { rows: state.dupAudit ? [{ '?column?': 1 }] : [] };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { db: { withTenant }, calls, query };
}

const accepted = (over: Record<string, unknown> = {}) => ({
  projectId: PROJECT,
  commitSha: SHA,
  status: 'accepted' as const,
  manifest: {
    status: 'accepted' as const,
    stats: { fileCount: 3, totalBytes: 30, excludedCount: 1, excludedReasons: { symlink: 1 } },
    files: [{ path: 'src/a.ts', size: 5, sha256: 'c'.repeat(64) }],
  },
  snapshot: {
    objectKey: `tenants/${ORG}/snapshots/66666666-6666-4666-8666-666666666666.tar.gz`,
    contentHash: 'b'.repeat(64),
    fileCount: 3,
    totalBytes: 30,
  },
  history: null,
  avResult: 'clean' as const,
  ...over,
});

function makeService(db: unknown, extras: { app?: unknown; queue?: unknown; manifests?: unknown } = {}) {
  const queue = (extras.queue as { enqueueDetect: jest.Mock }) ?? { enqueueDetect: jest.fn().mockResolvedValue(undefined) };
  const sync = { loadTarget: jest.fn(async () => target) };
  const app = extras.app ?? { createInstallationToken: jest.fn() };
  const manifests = (extras.manifests as { record: jest.Mock }) ?? { record: jest.fn().mockResolvedValue(true) };
  return {
    svc: new GithubInternalService(db as never, app as never, sync as never, queue as never, manifests as never),
    queue,
    sync,
    app,
    manifests,
  };
}

describe('clone token', () => {
  // Every logging channel is captured, so a leak through Nest's Logger or console would be caught.
  const logSpies: jest.SpyInstance[] = [];
  beforeEach(() => {
    for (const m of ['log', 'warn', 'error', 'debug', 'verbose'] as const) logSpies.push(jest.spyOn(Logger.prototype, m).mockImplementation());
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) logSpies.push(jest.spyOn(console, m).mockImplementation());
  });
  afterEach(() => {
    logSpies.splice(0).forEach((s) => s.mockRestore());
  });
  const logged = (): string => JSON.stringify(logSpies.flatMap((s) => s.mock.calls));

  it('asks GitHub for ONE repository with contents:read only', async () => {
    const m = makeDb();
    const app = { createInstallationToken: jest.fn().mockResolvedValue({ token: FAKE_TOKEN, expiresAt: '2030-01-01T00:00:00Z' }) };
    const { svc } = makeService(m.db, { app });
    const out = await svc.mintCloneToken(ORG, PROJECT);
    expect(out).toEqual({ token: FAKE_TOKEN, expiresAt: '2030-01-01T00:00:00Z' });
    expect(app.createInstallationToken).toHaveBeenCalledWith('42', { repositoryIds: [777], permissions: { contents: 'read' } });
  });

  it('NEVER logs the token and never writes it to the database (success path)', async () => {
    const m = makeDb();
    const app = { createInstallationToken: jest.fn().mockResolvedValue({ token: FAKE_TOKEN, expiresAt: '2030-01-01T00:00:00Z' }) };
    const { svc } = makeService(m.db, { app });
    await svc.mintCloneToken(ORG, PROJECT);
    expect(logged()).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify(m.calls)).not.toContain(FAKE_TOKEN); // audit row has the project id only
    // The audit row exists and says what happened without the secret.
    expect(m.calls.some((c) => c.sql.includes('INSERT INTO audit_log') && String(c.params[3]) === 'github.clone_token_issued')).toBe(true);
  });

  it('does not log or leak the token when GitHub fails', async () => {
    const m = makeDb();
    const app = { createInstallationToken: jest.fn().mockRejectedValue(new GithubApiError(403, 'create installation token')) };
    const { svc } = makeService(m.db, { app });
    const err = await svc.mintCloneToken(ORG, PROJECT).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(JSON.stringify((err as ConflictException).getResponse())).not.toContain(FAKE_TOKEN);
    expect(logged()).not.toContain(FAKE_TOKEN);
  });

  it('refuses a project that is not found (foreign or non-GitHub) and a suspended installation', async () => {
    const m = makeDb();
    const a = makeService(m.db);
    a.sync.loadTarget.mockResolvedValueOnce(null as never);
    await expect(a.svc.mintCloneToken(ORG, PROJECT)).rejects.toBeInstanceOf(NotFoundException);
    const b = makeService(m.db);
    b.sync.loadTarget.mockResolvedValueOnce({ ...target, suspended: true } as never);
    await expect(b.svc.mintCloneToken(ORG, PROJECT)).rejects.toBeInstanceOf(ConflictException);
    expect((b.app as { createInstallationToken: jest.Mock }).createInstallationToken).not.toHaveBeenCalled();
  });
});

describe('ingest-result', () => {
  it('creates the snapshot, points the project at it, writes an audit row, then enqueues detection', async () => {
    const m = makeDb();
    const { svc, queue } = makeService(m.db);
    await svc.recordResult(ORG, accepted() as never);
    const insert = m.calls.find((c) => c.sql.includes('INSERT INTO snapshots'))!;
    expect(insert.params).toEqual([
      ORG,
      PROJECT,
      'b'.repeat(64),
      3,
      30,
      expect.stringContaining('.tar.gz'),
      SHA,
      'main', // branch = the project's tracked branch
      null,
      null,
    ]);
    expect(m.calls.some((c) => c.sql.includes('UPDATE projects SET last_snapshot_id'))).toBe(true);
    expect(m.calls.some((c) => c.sql.includes('INSERT INTO audit_log'))).toBe(true);
    expect(queue.enqueueDetect).toHaveBeenCalledWith({ snapshotId: SNAPSHOT, orgId: ORG, objectKey: expect.stringContaining('.tar.gz') });
  });

  it('records the per-file manifest with the transaction client right after the snapshot row exists', async () => {
    const m = makeDb();
    const { svc, manifests } = makeService(m.db);
    await svc.recordResult(ORG, accepted() as never);
    expect(manifests.record).toHaveBeenCalledTimes(1);
    const [client, arg] = manifests.record.mock.calls[0] as [{ query: unknown }, Record<string, unknown>];
    expect(client.query).toBe(m.query);
    expect(arg).toEqual({ orgId: ORG, snapshotId: SNAPSHOT, files: [{ path: 'src/a.ts', size: 5, sha256: 'c'.repeat(64) }] });
  });

  it('does not touch the manifest writer on a replay or when no files were reported', async () => {
    const replay = makeService(makeDb({ snapshotExists: true }).db);
    await replay.svc.recordResult(ORG, accepted() as never);
    expect(replay.manifests.record).not.toHaveBeenCalled();
    const empty = makeService(makeDb().db);
    await empty.svc.recordResult(ORG, accepted({ manifest: { status: 'accepted', stats: { fileCount: 0, totalBytes: 0, excludedCount: 0, excludedReasons: {} }, files: [] } }) as never);
    expect(empty.manifests.record).not.toHaveBeenCalled();
  });

  it('stores the history bundle key and commit count when a bundle was produced', async () => {
    const m = makeDb();
    const { svc } = makeService(m.db);
    const bundle = `tenants/${ORG}/snapshots/66666666-6666-4666-8666-666666666666.history.bundle`;
    await svc.recordResult(ORG, accepted({ history: { bundleObjectKey: bundle, commitCount: 120, truncated: false } }) as never);
    const insert = m.calls.find((c) => c.sql.includes('INSERT INTO snapshots'))!;
    expect(insert.params.slice(-2)).toEqual([bundle, 120]);
  });

  it('IDEMPOTENT: a replay for a commit that already has a live snapshot changes nothing and enqueues nothing', async () => {
    const m = makeDb({ snapshotExists: true });
    const { svc, queue } = makeService(m.db);
    await svc.recordResult(ORG, accepted() as never);
    expect(m.calls.some((c) => c.sql.includes('INSERT INTO snapshots'))).toBe(false);
    expect(m.calls.some((c) => c.sql.includes('UPDATE projects'))).toBe(false);
    expect(m.calls.some((c) => c.sql.includes('INSERT INTO audit_log'))).toBe(false);
    expect(queue.enqueueDetect).not.toHaveBeenCalled();
  });

  it('takes the project row lock before deciding (serialises concurrent reports)', async () => {
    const m = makeDb();
    const { svc } = makeService(m.db);
    await svc.recordResult(ORG, accepted() as never);
    expect(m.calls[0]!.sql).toContain('FOR UPDATE');
  });

  it('does not fail the worker call when enqueueing detection fails', async () => {
    const m = makeDb();
    const queue = { enqueueDetect: jest.fn().mockRejectedValue(new Error('redis down')) };
    const { svc } = makeService(m.db, { queue });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await expect(svc.recordResult(ORG, accepted() as never)).resolves.toBeUndefined();
  });

  it('refuses object keys outside the tenant snapshot prefix (another org, traversal, wrong extension)', async () => {
    const m = makeDb();
    const { svc } = makeService(m.db);
    const bad = [
      `tenants/${OTHER_PROJECT}/snapshots/66666666-6666-4666-8666-666666666666.tar.gz`,
      `tenants/${ORG}/snapshots/../uploads/x.tar.gz`,
      `tenants/${ORG}/snapshots/66666666-6666-4666-8666-666666666666.zip`,
    ];
    for (const objectKey of bad) {
      await expect(
        svc.recordResult(ORG, accepted({ snapshot: { objectKey, contentHash: 'b'.repeat(64), fileCount: 1, totalBytes: 1 } }) as never),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(
      svc.recordResult(
        ORG,
        accepted({ history: { bundleObjectKey: `tenants/${ORG}/snapshots/x.history.bundle`, commitCount: 1, truncated: false } }) as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(m.query).not.toHaveBeenCalled(); // validated before any lock is taken
  });

  it('404 for an unknown or foreign project and 409 for a ZIP project', async () => {
    await expect(makeService(makeDb({ projectSource: null }).db).svc.recordResult(ORG, accepted() as never)).rejects.toBeInstanceOf(NotFoundException);
    await expect(makeService(makeDb({ projectSource: 'zip' }).db).svc.recordResult(ORG, accepted() as never)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejected: audit row with the malware code winning over the validator; replay within the hour writes nothing', async () => {
    const rejected = {
      projectId: PROJECT,
      commitSha: SHA,
      status: 'rejected' as const,
      manifest: { status: 'rejected' as const, rejection: { code: 'too_many_files' as const }, stats: { fileCount: 0, totalBytes: 0, excludedCount: 0, excludedReasons: {} }, files: [] },
      avResult: 'infected' as const,
    };
    const first = makeDb();
    await makeService(first.db).svc.recordResult(ORG, rejected as never);
    const audit = first.calls.find((c) => c.sql.includes('INSERT INTO audit_log'))!;
    expect(String(audit.params[3])).toBe('github.ingest_rejected');
    expect(String(audit.params[6])).toContain('malware_detected');
    expect(first.calls.some((c) => c.sql.includes('INSERT INTO snapshots'))).toBe(false);

    const replay = makeDb({ dupAudit: true });
    await makeService(replay.db).svc.recordResult(ORG, rejected as never);
    expect(replay.calls.some((c) => c.sql.includes('INSERT INTO audit_log'))).toBe(false);
  });

  it('error: truncated message goes to the audit trail only', async () => {
    const m = makeDb();
    await makeService(m.db).svc.recordResult(ORG, {
      projectId: PROJECT,
      commitSha: SHA,
      status: 'error' as const,
      avResult: 'not_run' as const,
      errorMessage: 'x'.repeat(500),
    } as never);
    const audit = m.calls.find((c) => c.sql.includes('INSERT INTO audit_log'))!;
    expect(String(audit.params[3])).toBe('github.ingest_failed');
    expect(m.calls.some((c) => c.sql.includes('INSERT INTO snapshots'))).toBe(false);
  });
});

describe('GithubInternalController token binding', () => {
  const svc = {
    mintCloneToken: jest.fn().mockResolvedValue({ token: FAKE_TOKEN, expiresAt: 'x' }),
    recordResult: jest.fn().mockResolvedValue(undefined),
  };
  const ctrl = new GithubInternalController(svc as never);
  beforeEach(() => {
    svc.mintCloneToken.mockClear();
    svc.recordResult.mockClear();
  });
  const req = (worker: Record<string, unknown> | undefined) => ({ headers: {}, worker }) as never;

  it('serves a token bound to the same project, using the org from the TOKEN', async () => {
    await ctrl.cloneToken(req({ orgId: ORG, scope: 'github', projectId: PROJECT }), { projectId: PROJECT });
    expect(svc.mintCloneToken).toHaveBeenCalledWith(ORG, PROJECT);
  });

  it('refuses a token bound to another project, or bound to none (even within the same org)', async () => {
    await expect(ctrl.cloneToken(req({ orgId: ORG, scope: 'github', projectId: OTHER_PROJECT }), { projectId: PROJECT })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(ctrl.cloneToken(req({ orgId: ORG, scope: 'github' }), { projectId: PROJECT })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.ingestResult(req({ orgId: ORG, scope: 'github', projectId: OTHER_PROJECT }), accepted())).rejects.toBeInstanceOf(ForbiddenException);
    expect(svc.mintCloneToken).not.toHaveBeenCalled();
    expect(svc.recordResult).not.toHaveBeenCalled();
  });

  it('rejects invalid bodies with field paths only', async () => {
    const err = await ctrl
      .cloneToken(req({ orgId: ORG, scope: 'github', projectId: PROJECT }), { projectId: 'not-a-uuid' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).not.toContain('not-a-uuid');
    await expect(ctrl.ingestResult(req({ orgId: ORG, scope: 'github', projectId: PROJECT }), { ...accepted(), commitSha: 'main' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('fails closed when the guard did not run', async () => {
    await expect(ctrl.cloneToken(req(undefined), { projectId: PROJECT })).rejects.toThrow('WorkerTokenGuard did not run');
  });
});
