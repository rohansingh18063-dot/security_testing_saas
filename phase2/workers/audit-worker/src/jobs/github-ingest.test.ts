import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UnrecoverableError } from 'bullmq';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GithubIngestResultRequestSchema } from '@audit/shared';
import { ApiError } from '../api-client.js';
import {
  buildCloneArgs,
  createGithubInternalApi,
  dockerCliEnv,
  handleGithubIngestJob,
  processGithubIngest,
  runCloneContainer,
  type GithubIngestDeps,
  type GithubInternalApi,
  type ValidJobData,
} from './github-ingest.js';
import { packAcceptedFiles, scanTree } from './github-tree.js';

// Obviously fake values.
const FAKE_TOKEN = 'fake-installation-token-not-real-0000';
const FAKE_HEADER = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${FAKE_TOKEN}`).toString('base64')}`;
const SHA = 'a'.repeat(40);
const ORG = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const BUNDLE_BYTES = '# v2 git bundle\n' + 'x'.repeat(100);

const DATA: ValidJobData = {
  projectId: PROJECT,
  orgId: ORG,
  installationId: '12345',
  repoFullName: 'octo-org/octo-repo',
  commitSha: SHA,
  workerToken: 'fake-worker-token',
};

const CFG = {
  S3_BUCKET_WORKSPACES: 'workspaces',
  AUDIT_TMP_DIR: '', // set per test
  DOCKER_BIN: 'docker',
  CLAMAV_IMAGE: 'audit-clamav:local',
  CLAMAV_DB_DIR: '/var/clamdb',
  GITHUB_CLONE_IMAGE: 'audit-github-clone:local',
  GITHUB_CLONE_BASE_URL: 'https://github.com',
  GITHUB_CLONE_DOCKER_NETWORK: 'bridge',
  GITHUB_CLONE_TIMEOUT_SECONDS: 900,
  GITHUB_HISTORY_ENABLED: true,
  GITHUB_HISTORY_MAX_COMMITS: 20000,
};

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'gh-ingest-test-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

/** The host dir behind '--mount type=bind,source=<dir>,target=/out'. */
function outDirFrom(args: string[]): string {
  const m = args.find((a) => a.startsWith('type=bind,source=') && a.endsWith(',target=/out'));
  if (!m) throw new Error('no /out mount');
  return m.slice('type=bind,source='.length, -',target=/out'.length);
}

interface Harness {
  deps: GithubIngestDeps;
  puts: { Bucket: string; Key: string }[];
  deletes: string[];
  cloneCalls: { args: string[]; env: NodeJS.ProcessEnv }[];
  scannerCalls: { image: string; targetDir: string; outDir: string; extraMounts?: { host: string; container: string }[] }[];
  api: GithubInternalApi & { posted: unknown[] };
  tmp: string;
}

interface Plan {
  status?: unknown; // content of clone-status.json; undefined = default ok; null = write nothing
  files?: Record<string, string>;
  bundle?: string | null;
  av?: unknown; // content of av.json; null = write nothing
  cloneResult?: { exitCode: number; timedOut: boolean };
  tokenFails?: boolean;
  s3Throws?: boolean;
  cfg?: Partial<typeof CFG>;
  scanTreeOverride?: GithubIngestDeps['scanTree'];
}

async function harness(plan: Plan = {}): Promise<Harness> {
  const tmp = await mkdtemp(join(root, 'job-'));
  const puts: Harness['puts'] = [];
  const deletes: string[] = [];
  const cloneCalls: Harness['cloneCalls'] = [];
  const scannerCalls: Harness['scannerCalls'] = [];
  const posted: unknown[] = [];
  const api = {
    posted,
    fetchCloneToken: async () => {
      if (plan.tokenFails) throw new Error(`boom ${FAKE_TOKEN}`);
      return { token: FAKE_TOKEN, expiresAt: '2030-01-01T00:00:00Z' };
    },
    postIngestResult: async (b: unknown) => {
      posted.push(b);
    },
  } as Harness['api'];

  const deps: GithubIngestDeps = {
    config: { ...CFG, AUDIT_TMP_DIR: root, ...plan.cfg },
    api,
    s3: {
      send: async (cmd: { constructor: { name: string }; input: { Bucket: string; Key: string } }) => {
        if (cmd.constructor.name === 'DeleteObjectCommand') {
          deletes.push(cmd.input.Key);
          return {};
        }
        if (plan.s3Throws) throw new Error(`S3 exploded for ${FAKE_TOKEN} /secret/path`);
        puts.push({ Bucket: cmd.input.Bucket, Key: cmd.input.Key });
        return {};
      },
    } as unknown as GithubIngestDeps['s3'],
    runClone: async (o) => {
      cloneCalls.push({ args: o.args, env: o.env });
      const out = outDirFrom(o.args);
      if (plan.status !== null) {
        await writeFile(
          join(out, 'clone-status.json'),
          JSON.stringify(plan.status ?? { status: 'ok', history: 'ok', historyTruncated: false, commitCount: 42 }),
        );
      }
      const files = plan.files ?? { 'src/index.ts': 'export {};\n', 'README.md': '# fake\n' };
      for (const [rel, content] of Object.entries(files)) {
        const full = join(out, 'tree', ...rel.split('/'));
        await mkdir(join(full, '..'), { recursive: true });
        await writeFile(full, content);
      }
      if (plan.bundle !== null) await writeFile(join(out, 'history.bundle'), plan.bundle ?? BUNDLE_BYTES);
      return plan.cloneResult ?? { exitCode: 0, timedOut: false };
    },
    runScanner: async (o) => {
      scannerCalls.push({ image: o.image, targetDir: o.targetDir, outDir: o.outDir, extraMounts: o.extraMounts });
      if (plan.av !== null) await writeFile(join(o.outDir, 'av.json'), JSON.stringify(plan.av ?? { result: 'clean', infected: [] }));
      return { exitCode: 0, durationMs: 1, stderrTail: '' };
    },
    scanTree: plan.scanTreeOverride ?? scanTree,
    pack: packAcceptedFiles,
    newId: (() => {
      let n = 0;
      return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
    })(),
    parentEnv: { PATH: '/usr/bin', DOCKER_HOST: 'unix:///var/run/docker.sock', S3_SECRET_KEY: 'fake-s3-secret', REDIS_URL: 'redis://fake' },
  };
  return { deps, puts, deletes, cloneCalls, scannerCalls, api, tmp };
}

const cloneOpts = {
  image: 'audit-github-clone:local',
  name: 'audit-gh-clone-1',
  outDir: '/tmp/x/clone',
  network: 'bridge',
  repo: 'octo-org/octo-repo',
  sha: SHA,
  baseUrl: 'https://github.com',
  history: true,
  maxCommits: 20000,
};

describe('buildCloneArgs', () => {
  const args = buildCloneArgs(cloneOpts);
  const pairs = (flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1] ?? ''] : []));

  it('carries the secret by NAME only and never a value', () => {
    expect(pairs('-e')).toContain('GIT_AUTH_HEADER');
    expect(args.some((a) => a.startsWith('GIT_AUTH_HEADER='))).toBe(false);
    expect(args.join(' ')).not.toMatch(/AUTHORIZATION|basic |x-access-token/i);
  });

  it('is hardened except for the network it needs', () => {
    expect(args[0]).toBe('run');
    expect(args).toContain('--rm');
    expect(args).toContain('--read-only');
    expect(pairs('--cap-drop')).toEqual(['ALL']);
    expect(pairs('--security-opt')).toEqual(['no-new-privileges']);
    expect(pairs('--user')).toEqual(['65532:65532']);
    expect(pairs('--pids-limit')).toHaveLength(1);
    expect(pairs('--memory')).toHaveLength(1);
    expect(pairs('--network')).toEqual(['bridge']);
    expect(args).not.toContain('--privileged');
    expect(args.join(' ')).not.toContain('docker.sock');
    expect(args[args.length - 1]).toBe('audit-github-clone:local');
  });

  it('passes repository, commit and history settings as plain variables', () => {
    expect(pairs('-e')).toEqual(
      expect.arrayContaining(['CLONE_REPO=octo-org/octo-repo', `CLONE_SHA=${SHA}`, 'CLONE_HISTORY=1', 'CLONE_MAX_COMMITS=20000', 'CLONE_BASE_URL=https://github.com']),
    );
    expect(buildCloneArgs({ ...cloneOpts, history: false }).join(' ')).toContain('CLONE_HISTORY=0');
  });

  it.each([
    ['repo with shell text', { repo: 'a/b; rm -rf /' }],
    ['repo with traversal-like text', { repo: '../x' }],
    ['non-hex sha', { sha: 'z'.repeat(40) }],
    ['short sha', { sha: 'abc123' }],
    ['http base url', { baseUrl: 'http://github.com' }],
    ['base url with a space', { baseUrl: 'https://github.com/x y' }],
    ['network with option text', { network: '--privileged' }],
    ['out dir with a comma', { outDir: '/tmp/a,readonly=false' }],
    ['history cap too large', { maxCommits: 20001 }],
    ['image with a space', { image: 'img --privileged' }],
  ])('rejects %s', (_label, over) => {
    expect(() => buildCloneArgs({ ...cloneOpts, ...over })).toThrow();
  });
});

describe('dockerCliEnv', () => {
  it('adds the header and drops the worker secrets, keeping what docker needs', () => {
    const env = dockerCliEnv(
      { PATH: '/usr/bin', DOCKER_HOST: 'tcp://x', S3_SECRET_KEY: 's', S3_ACCESS_KEY: 'a', REDIS_URL: 'r', GITHUB_APP_PRIVATE_KEY: 'k', NPM_TOKEN: 't', HOME: '/h' },
      FAKE_HEADER,
    );
    expect(env.GIT_AUTH_HEADER).toBe(FAKE_HEADER);
    expect(env.PATH).toBe('/usr/bin');
    expect(env.DOCKER_HOST).toBe('tcp://x');
    expect(env.HOME).toBe('/h');
    for (const k of ['S3_SECRET_KEY', 'S3_ACCESS_KEY', 'REDIS_URL', 'GITHUB_APP_PRIVATE_KEY', 'NPM_TOKEN']) expect(env[k]).toBeUndefined();
  });
});

describe('runCloneContainer', () => {
  function fakeSpawn() {
    const calls: { cmd: string; args: string[]; env: NodeJS.ProcessEnv | undefined }[] = [];
    const children: EventEmitter[] = [];
    const spawnImpl = ((cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv }) => {
      const c = new EventEmitter();
      children.push(c);
      calls.push({ cmd, args, env: opts.env });
      return c;
    }) as never;
    return { calls, children, spawnImpl };
  }

  it('passes the header through the environment only', async () => {
    const { calls, children, spawnImpl } = fakeSpawn();
    const env = dockerCliEnv({ PATH: '/usr/bin' }, FAKE_HEADER);
    const p = runCloneContainer({ dockerBin: 'docker', args: buildCloneArgs(cloneOpts), env, name: 'n', timeoutMs: 60_000, spawnImpl });
    children[0]!.emit('close', 0);
    await expect(p).resolves.toEqual({ exitCode: 0, timedOut: false });
    expect(calls[0]!.env?.GIT_AUTH_HEADER).toBe(FAKE_HEADER);
    expect(JSON.stringify(calls[0]!.args)).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify(calls[0]!.args)).not.toContain(Buffer.from(`x-access-token:${FAKE_TOKEN}`).toString('base64'));
  });

  it('kills the named container on timeout, with no secret in the kill command', async () => {
    const { calls, children, spawnImpl } = fakeSpawn();
    const env = dockerCliEnv({ PATH: '/usr/bin' }, FAKE_HEADER);
    const p = runCloneContainer({ dockerBin: 'docker', args: ['run'], env, name: 'audit-gh-clone-9', timeoutMs: 5, spawnImpl });
    await new Promise((r) => setTimeout(r, 30));
    expect(calls[1]).toMatchObject({ cmd: 'docker', args: ['kill', 'audit-gh-clone-9'] });
    expect(calls[1]!.env).toBeUndefined();
    children[0]!.emit('close', 137);
    await expect(p).resolves.toEqual({ exitCode: 137, timedOut: true });
  });

  it('rejects when docker cannot start', async () => {
    const { children, spawnImpl } = fakeSpawn();
    const p = runCloneContainer({ dockerBin: 'docker', args: ['run'], env: {}, name: 'n', timeoutMs: 60_000, spawnImpl });
    children[0]!.emit('error', new Error('ENOENT'));
    await expect(p).rejects.toThrow();
  });
});

describe('processGithubIngest: success', () => {
  it('fetches the token from the API, hands it to the container only through env, and never logs it', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void logs.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void logs.push(a.join(' ')));
    const h = await harness();
    const r = await processGithubIngest(DATA, h.deps, h.tmp);

    expect(r.status).toBe('accepted');
    expect(h.cloneCalls).toHaveLength(1);
    const call = h.cloneCalls[0]!;
    expect(call.env.GIT_AUTH_HEADER).toBe(FAKE_HEADER);
    expect(call.env.S3_SECRET_KEY).toBeUndefined();
    expect(JSON.stringify(call.args)).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify(call.args)).not.toContain('AUTHORIZATION');
    // The token is not in the result body nor in anything logged.
    expect(JSON.stringify(r)).not.toContain(FAKE_TOKEN);
    expect(logs.join('\n')).not.toContain(FAKE_TOKEN);
    expect(logs.join('\n')).not.toContain(Buffer.from(`x-access-token:${FAKE_TOKEN}`).toString('base64'));
  });

  it('produces a valid accepted result: manifest, snapshot, history, clean antivirus', async () => {
    const h = await harness();
    const r = await processGithubIngest(DATA, h.deps, h.tmp);
    expect(GithubIngestResultRequestSchema.safeParse(r).success).toBe(true);
    if (r.status !== 'accepted') throw new Error('expected accepted');
    expect(r).toMatchObject({ projectId: PROJECT, commitSha: SHA, avResult: 'clean' });
    expect(r.manifest?.files.map((f) => f.path)).toEqual(['README.md', 'src/index.ts']);
    expect(r.snapshot).toMatchObject({ fileCount: 2, contentHash: r.manifest?.contentHash });
    expect(r.snapshot?.objectKey).toBe(`tenants/${ORG}/snapshots/00000000-0000-4000-8000-000000000003.tar.gz`);
    expect(r.history).toEqual({
      bundleObjectKey: `tenants/${ORG}/snapshots/00000000-0000-4000-8000-000000000003.history.bundle`,
      commitCount: 42,
      truncated: false,
    });
    // Both objects went to the workspaces bucket, under the tenant prefix.
    expect(h.puts.map((p) => p.Bucket)).toEqual(['workspaces', 'workspaces']);
    expect(h.puts.every((p) => p.Key.startsWith(`tenants/${ORG}/snapshots/`))).toBe(true);
  });

  it('runs ClamAV over the tree only, read-only, with the signature DB mounted', async () => {
    const h = await harness();
    await processGithubIngest(DATA, h.deps, h.tmp);
    expect(h.scannerCalls).toHaveLength(1);
    const s = h.scannerCalls[0]!;
    expect(s.image).toBe('audit-clamav:local');
    expect(s.targetDir.replace(/\\/g, '/')).toMatch(/\/clone\/tree$/);
    expect(s.extraMounts).toEqual([{ host: expect.stringContaining('clamdb'), container: '/db' }]);
  });

  it('requests no history when disabled, and uploads no bundle', async () => {
    const h = await harness({ cfg: { GITHUB_HISTORY_ENABLED: false } });
    const r = await processGithubIngest(DATA, h.deps, h.tmp);
    expect(h.cloneCalls[0]!.args.join(' ')).toContain('CLONE_HISTORY=0');
    expect(r.status).toBe('accepted');
    expect(r.history).toBeNull();
    expect(h.puts).toHaveLength(1);
  });

  it('a job-level includeHistory overrides the worker default', async () => {
    const h = await harness({ cfg: { GITHUB_HISTORY_ENABLED: false } });
    await processGithubIngest({ ...DATA, includeHistory: true }, h.deps, h.tmp);
    expect(h.cloneCalls[0]!.args.join(' ')).toContain('CLONE_HISTORY=1');
  });

  it('reports a truncated history honestly', async () => {
    const h = await harness({ status: { status: 'ok', history: 'ok', historyTruncated: true, commitCount: 20000 } });
    const r = await processGithubIngest(DATA, h.deps, h.tmp);
    expect(r.history).toMatchObject({ commitCount: 20000, truncated: true });
  });

  it('still accepts the snapshot when history failed or the bundle is not a bundle (history null, not an error)', async () => {
    const failed = await harness({ status: { status: 'ok', history: 'failed', historyTruncated: false, commitCount: 0 } });
    const r1 = await processGithubIngest(DATA, failed.deps, failed.tmp);
    expect(r1.status).toBe('accepted');
    expect(r1.history).toBeNull();

    const junk = await harness({ bundle: 'this is not a git bundle at all' });
    const r2 = await processGithubIngest(DATA, junk.deps, junk.tmp);
    expect(r2.status).toBe('accepted');
    expect(r2.history).toBeNull();
    expect(junk.puts).toHaveLength(1); // the snapshot only
  });
});

describe('processGithubIngest: failure paths', () => {
  const FIXED = (r: { errorMessage?: string }) => {
    expect(r.errorMessage).toBeTruthy();
    expect(r.errorMessage).not.toContain(FAKE_TOKEN);
    expect(r.errorMessage).not.toContain('/secret/path');
    expect(r.errorMessage).not.toMatch(/boom|exploded/);
  };

  it('reports error when the clone token cannot be fetched (message does not echo the cause)', async () => {
    const h = await harness({ tokenFails: true });
    const r = await processGithubIngest(DATA, h.deps, h.tmp);
    expect(r).toMatchObject({ status: 'error', avResult: 'not_run', projectId: PROJECT, commitSha: SHA });
    FIXED(r);
    expect(h.cloneCalls).toHaveLength(0);
  });

  it.each([
    ['timeout', { exitCode: -1, timedOut: true }],
    ['non-zero exit', { exitCode: 2, timedOut: false }],
  ])('reports error on clone %s and does not scan or upload', async (_n, cloneResult) => {
    const h = await harness({ cloneResult });
    const r = await processGithubIngest(DATA, h.deps, h.tmp);
    expect(r.status).toBe('error');
    expect(h.scannerCalls).toHaveLength(0);
    expect(h.puts).toHaveLength(0);
  });

  it('reports error when clone-status.json is missing, malformed or says error', async () => {
    const missing = await harness({ status: null });
    expect((await processGithubIngest(DATA, missing.deps, missing.tmp)).status).toBe('error');

    const bad = await harness({ status: { status: 'ok', history: 'maybe' } });
    expect((await processGithubIngest(DATA, bad.deps, bad.tmp)).status).toBe('error');

    const tooLarge = await harness({ status: { status: 'error', reason: 'too_large' } });
    const r = await processGithubIngest(DATA, tooLarge.deps, tooLarge.tmp);
    expect(r).toMatchObject({ status: 'error', errorMessage: 'The repository is larger than the allowed size' });
    expect(tooLarge.puts).toHaveLength(0);
  });

  it('returns rejected (not error) when the tree check rejects, without scanning or uploading', async () => {
    const h = await harness({
      scanTreeOverride: async () => ({
        files: [],
        manifest: {
          status: 'rejected',
          rejection: { code: 'too_many_files', detail: 'The repository has more than 20000 files.' },
          stats: { fileCount: 0, totalBytes: 0, excludedCount: 0, excludedReasons: {} },
          files: [],
        },
      }),
    });
    const r = await processGithubIngest(DATA, h.deps, h.tmp);
    expect(r.status).toBe('rejected');
    expect(r.manifest?.rejection?.code).toBe('too_many_files');
    expect(r.avResult).toBe('not_run');
    expect(h.scannerCalls).toHaveLength(0);
    expect(h.puts).toHaveLength(0);
  });

  it('rejects an infected tree with malware_detected, forwards no file list and stores nothing', async () => {
    const h = await harness({ av: { result: 'infected', infected: [{ path: 'secret-name.exe', signature: 'X' }] } });
    const r = await processGithubIngest(DATA, h.deps, h.tmp);
    expect(r).toMatchObject({ status: 'rejected', avResult: 'infected' });
    expect(r.manifest?.rejection?.code).toBe('malware_detected');
    expect(r.manifest?.files).toEqual([]);
    expect(JSON.stringify(r)).not.toContain('secret-name.exe');
    expect(h.puts).toHaveLength(0);
  });

  it.each([
    ['error verdict', { result: 'error', infected: [] }],
    ['unknown verdict', { result: 'weird' }],
    ['no av.json', null],
  ])('treats antivirus %s as error, never as clean', async (_n, av) => {
    const h = await harness({ av });
    const r = await processGithubIngest(DATA, h.deps, h.tmp);
    expect(r.status).toBe('error');
    expect(h.puts).toHaveLength(0);
  });

  it('reports a fixed-text error when the upload fails, and the thrown text is not forwarded', async () => {
    const h = await harness({ s3Throws: true });
    const r = await processGithubIngest(DATA, h.deps, h.tmp);
    expect(r.status).toBe('error');
    FIXED(r);
  });

  it('reports error when the tree walk throws (our own filesystem trouble)', async () => {
    const h = await harness({
      scanTreeOverride: async () => {
        throw new Error('EACCES /secret/path');
      },
    });
    const r = await processGithubIngest(DATA, h.deps, h.tmp);
    expect(r.status).toBe('error');
    FIXED(r);
  });
});

describe('handleGithubIngestJob', () => {
  it('delivers an error result as a normal completion', async () => {
    const h = await harness({ cloneResult: { exitCode: 1, timedOut: false } });
    await expect(handleGithubIngestJob({ id: 'j1', data: { ...DATA } }, () => h.deps)).resolves.toBeUndefined();
    expect(h.api.posted).toHaveLength(1);
    expect(h.api.posted[0]).toMatchObject({ status: 'error', projectId: PROJECT });
  });

  it('removes its temp directory', async () => {
    const h = await harness();
    await handleGithubIngestJob({ id: 'j2', data: { ...DATA } }, () => h.deps);
    const left = (await readdir(root)).filter((n) => n.startsWith('ghingest-'));
    expect(left).toEqual([]);
  });

  it('throws UnrecoverableError for invalid job data (hostile values never reach a container)', async () => {
    const h = await harness();
    for (const bad of [{ ...DATA, commitSha: 'main' }, { ...DATA, repoFullName: 'a/b;c' }, { ...DATA, orgId: '../x' }, { ...DATA, projectId: 'nope' }]) {
      await expect(handleGithubIngestJob({ id: 'j3', data: bad }, () => h.deps)).rejects.toBeInstanceOf(UnrecoverableError);
    }
    expect(h.cloneCalls).toHaveLength(0);
  });

  it('deletes uploaded objects when the result cannot be delivered, then fails the job', async () => {
    const h = await harness();
    h.api.postIngestResult = async () => {
      throw new Error('network down');
    };
    await expect(handleGithubIngestJob({ id: 'j4', data: { ...DATA } }, () => h.deps)).rejects.toThrow();
    expect(h.puts).toHaveLength(2);
    expect(h.deletes.sort()).toEqual(h.puts.map((p) => p.Key).sort());
  });

  it('does not retry when the API rejects the result (4xx)', async () => {
    const h = await harness();
    h.api.postIngestResult = async () => {
      throw new ApiError(400, 'bad');
    };
    await expect(handleGithubIngestJob({ id: 'j5', data: { ...DATA } }, () => h.deps)).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.deletes.length).toBe(2);
  });
});

describe('createGithubInternalApi', () => {
  it('sends the worker token in the header, the project id in the body, and never logs the clone token', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void logs.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void logs.push(a.join(' ')));
    const seen: { url: string; headers: Record<string, string>; body: string }[] = [];
    const fetchImpl = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
      seen.push({ url, headers: init.headers, body: init.body });
      return new Response(JSON.stringify({ token: FAKE_TOKEN, expiresAt: '2030-01-01T00:00:00Z' }), { status: 200 });
    }) as unknown as typeof fetch;
    const api = createGithubInternalApi({ baseUrl: 'http://api.test/', token: 'fake-worker-token', fetchImpl });
    const t = await api.fetchCloneToken(PROJECT);
    expect(t.token).toBe(FAKE_TOKEN);
    expect(seen[0]).toMatchObject({ url: 'http://api.test/v1/internal/github/clone-token', headers: { 'x-worker-token': 'fake-worker-token' } });
    expect(JSON.parse(seen[0]!.body)).toEqual({ projectId: PROJECT });
    expect(logs.join('\n')).not.toContain(FAKE_TOKEN);
  });

  it('does not retry a 4xx and gives up after the attempts on 5xx, with messages free of the token', async () => {
    let calls = 0;
    const fetch4xx = (async () => {
      calls++;
      return new Response('{}', { status: 403 });
    }) as unknown as typeof fetch;
    const a1 = createGithubInternalApi({ baseUrl: 'http://api.test', token: 'w', fetchImpl: fetch4xx, baseDelayMs: 1 });
    await expect(a1.fetchCloneToken(PROJECT)).rejects.toBeInstanceOf(ApiError);
    expect(calls).toBe(1);

    calls = 0;
    const fetch5xx = (async () => {
      calls++;
      return new Response('{}', { status: 503 });
    }) as unknown as typeof fetch;
    const a2 = createGithubInternalApi({ baseUrl: 'http://api.test', token: 'w', fetchImpl: fetch5xx, baseDelayMs: 1, maxAttempts: 3 });
    await expect(a2.fetchCloneToken(PROJECT)).rejects.toThrow(/after 3 attempts/);
    expect(calls).toBe(3);
  });
});
