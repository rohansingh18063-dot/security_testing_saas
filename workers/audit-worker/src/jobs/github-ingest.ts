// GitHub ingest job (Phase 2, queue GITHUB_INGEST_QUEUE = 'github-ingest').
//
// Flow for one job: ask the API for a short-lived clone token -> run the clone container (the ONLY step with
// network access; token via environment only) -> walk the checked-out tree with the same safety rules as ZIP
// ingest (github-tree.ts) -> ClamAV over the tree in a network-less container -> pack the accepted files and
// upload to the 'workspaces' bucket like ZIP snapshots -> upload the history bundle when one was produced ->
// POST the result to the API.
//
// Rules this file enforces:
//  - The token is held in memory only. It goes into the docker CLI's ENVIRONMENT (and from there into the
//    container via `-e GIT_AUTH_HEADER`, name only). It is never in argv, never logged, never in an error text.
//  - Container output is never read or logged (it derives from the repository). Only exit codes and the
//    fixed-shape clone-status.json are used, and that file is parsed strictly.
//  - Every failure becomes an 'error' result with a fixed message; nothing from the repository (names,
//    content) is put in a message. Objects uploaded before a definitive failure are deleted best-effort.
//  - Object keys are built from validated UUIDs only.
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DeleteObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { UnrecoverableError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import {
  GITHUB_INGEST_QUEUE,
  GithubIngestResultRequestSchema,
  type GithubIngestJobData,
  type IngestManifest,
} from '@audit/shared';
import { ApiError } from '../api-client.js';
import { log, logError } from '../log.js';
import { ContainerError, normalizeHostPath, runScannerContainer, type RunScannerOpts } from '../sandbox/container.js';
import { packAcceptedFiles, scanTree } from './github-tree.js';

type GithubIngestResultRequest = z.infer<typeof GithubIngestResultRequestSchema>;

// ---------------------------------------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------------------------------------

/**
 * Environment of the github-ingest worker. The audit worker's own config.ts has none of the GITHUB_* or CLAMAV_*
 * names yet (the integrator may merge this schema into it, see phase2/integration/a4-worker-github-ingest.md).
 * No database settings: the worker has no DB credentials by design.
 */
export const GithubIngestConfigSchema = z.object({
  S3_BUCKET_WORKSPACES: z.string().min(1).default('workspaces'),
  API_INTERNAL_URL: z.string().url().default('http://localhost:4000'),
  AUDIT_TMP_DIR: z.string().min(1).default('./.cache/audit'),
  DOCKER_BIN: z.string().min(1).default('docker'),
  CLAMAV_IMAGE: z.string().min(1).default('audit-clamav:local'),
  CLAMAV_DB_DIR: z.string().min(1),
  GITHUB_CLONE_IMAGE: z.string().min(1).default('audit-github-clone:local'),
  GITHUB_CLONE_BASE_URL: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://'), 'must be https')
    .default('https://github.com'),
  /** Docker network for the clone container. In production: a network whose egress allows only github.com. */
  GITHUB_CLONE_DOCKER_NETWORK: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/).default('bridge'),
  GITHUB_CLONE_TIMEOUT_SECONDS: z.coerce.number().int().min(30).max(3600).default(900),
  GITHUB_HISTORY_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  GITHUB_HISTORY_MAX_COMMITS: z.coerce.number().int().min(1).max(20000).default(20000),
  GITHUB_INGEST_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
});
export type GithubIngestConfig = z.infer<typeof GithubIngestConfigSchema>;

export function loadGithubIngestConfig(env: NodeJS.ProcessEnv = process.env): GithubIngestConfig {
  const parsed = GithubIngestConfigSchema.safeParse(env);
  if (!parsed.success) {
    // Names of bad variables only; never echo values.
    throw new Error(`Invalid github-ingest configuration: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  }
  return parsed.data;
}

/** The slice of the config the pipeline itself uses (tests pass a literal). */
export type GithubIngestRuntimeConfig = Pick<
  GithubIngestConfig,
  | 'S3_BUCKET_WORKSPACES'
  | 'AUDIT_TMP_DIR'
  | 'DOCKER_BIN'
  | 'CLAMAV_IMAGE'
  | 'CLAMAV_DB_DIR'
  | 'GITHUB_CLONE_IMAGE'
  | 'GITHUB_CLONE_BASE_URL'
  | 'GITHUB_CLONE_DOCKER_NETWORK'
  | 'GITHUB_CLONE_TIMEOUT_SECONDS'
  | 'GITHUB_HISTORY_ENABLED'
  | 'GITHUB_HISTORY_MAX_COMMITS'
>;

// ---------------------------------------------------------------------------------------------------------
// Job data
// ---------------------------------------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_RE = /^[0-9a-f]{40}$/;
// No '..' anywhere (same rule as clone.sh): the value is appended to the clone URL path.
const REPO_RE = /^(?!.*\.\.)[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

/**
 * Validated again here (the API is trusted, but these values end up in object keys and container
 * environment variables). `includeHistory` is NOT in the Phase 2 contract's GithubIngestJobData; the API
 * may add it, otherwise the worker default (GITHUB_HISTORY_ENABLED) applies.
 */
const JobDataSchema = z.object({
  projectId: z.string().regex(UUID_RE),
  orgId: z.string().regex(UUID_RE),
  installationId: z.string().min(1).max(40),
  repoFullName: z.string().regex(REPO_RE),
  commitSha: z.string().regex(SHA_RE),
  workerToken: z.string().min(1),
  includeHistory: z.boolean().optional(),
  /** Name used by the shared GithubIngestJobData contract (github-api.ts) and sent by the API; same meaning. */
  wantHistory: z.boolean().optional(),
});
export type ValidJobData = z.infer<typeof JobDataSchema>;

// ---------------------------------------------------------------------------------------------------------
// Internal API client (token scope 'github')
// ---------------------------------------------------------------------------------------------------------

export interface GithubInternalApi {
  /** POST /v1/internal/github/clone-token. The returned token is secret: never log or store it. */
  fetchCloneToken(projectId: string): Promise<{ token: string; expiresAt: string }>;
  /** POST /v1/internal/github/ingest-result (idempotent). */
  postIngestResult(body: GithubIngestResultRequest): Promise<void>;
}

const CloneTokenShape = z.object({ token: z.string().min(1), expiresAt: z.string().min(1) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createGithubInternalApi(o: {
  baseUrl: string;
  token: string;
  maxAttempts?: number;
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
}): GithubInternalApi {
  const f = o.fetchImpl ?? fetch;
  const max = o.maxAttempts ?? 5;
  const base = o.baseDelayMs ?? 500;
  const root = o.baseUrl.replace(/\/+$/, '');

  /** Retries network errors and 5xx; a 4xx is final. Messages carry the path and status only. */
  async function post(path: string, body: unknown, timeoutMs: number): Promise<unknown> {
    let lastErr = 'unknown';
    for (let attempt = 1; attempt <= max; attempt++) {
      try {
        const res = await f(`${root}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-worker-token': o.token },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) {
          const text = await res.text();
          return text ? (JSON.parse(text) as unknown) : null;
        }
        if (res.status >= 400 && res.status < 500) throw new ApiError(res.status, `API rejected POST ${path} with status ${res.status}`);
        lastErr = `status ${res.status}`;
      } catch (err) {
        if (err instanceof ApiError) throw err;
        lastErr = err instanceof Error ? err.name : 'network error';
      }
      if (attempt < max) await sleep(base * 2 ** (attempt - 1));
    }
    throw new Error(`API call POST ${path} failed after ${max} attempts (${lastErr})`);
  }

  return {
    async fetchCloneToken(projectId) {
      return CloneTokenShape.parse(await post('/v1/internal/github/clone-token', { projectId }, 20_000));
    },
    async postIngestResult(body) {
      // Validate before sending: a malformed body would be a 400 and a lost result.
      const checked = GithubIngestResultRequestSchema.parse(body);
      await post('/v1/internal/github/ingest-result', checked, 60_000);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Clone container
// ---------------------------------------------------------------------------------------------------------

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9_.:/@-]{0,255}$/;
const NETWORK_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const LIMIT_RE = /^[0-9]+(\.[0-9]+)?[kmgKMG]?$/;
const BASE_URL_RE = /^https:\/\/[A-Za-z0-9._:/-]{1,200}$/;

export interface CloneArgsOpts {
  image: string;
  name: string;
  /** Host dir mounted read-write at /out. */
  outDir: string;
  network: string;
  repo: string;
  sha: string;
  baseUrl: string;
  history: boolean;
  maxCommits: number;
  memory?: string;
  cpus?: string;
}

/**
 * Pure builder of the `docker run` argv for the clone container. Every value is validated and is its own array
 * element. The secret is NOT here: `-e GIT_AUTH_HEADER` (no '=value') tells docker to copy the variable from
 * the docker CLI's own environment (see runCloneContainer).
 * Hardening is the same as the scanner containers except for the network, which this container needs.
 */
export function buildCloneArgs(o: CloneArgsOpts): string[] {
  if (!NAME_RE.test(o.name)) throw new ContainerError('invalid_option', 'invalid container name');
  if (!IMAGE_RE.test(o.image)) throw new ContainerError('invalid_option', 'invalid image reference');
  if (!NETWORK_RE.test(o.network)) throw new ContainerError('invalid_option', 'invalid network name');
  if (!REPO_RE.test(o.repo)) throw new ContainerError('invalid_option', 'invalid repository name');
  if (!SHA_RE.test(o.sha)) throw new ContainerError('invalid_option', 'invalid commit id');
  if (!BASE_URL_RE.test(o.baseUrl)) throw new ContainerError('invalid_option', 'invalid clone base URL');
  const memory = o.memory ?? '2g';
  const cpus = o.cpus ?? '1';
  if (!LIMIT_RE.test(memory) || !LIMIT_RE.test(cpus)) throw new ContainerError('invalid_option', 'invalid resource limit');
  if (!Number.isInteger(o.maxCommits) || o.maxCommits < 1 || o.maxCommits > 20000) {
    throw new ContainerError('invalid_option', 'invalid history cap');
  }
  if (o.outDir.length === 0 || /[,\n\r\0]/.test(o.outDir)) throw new ContainerError('invalid_option', 'output path is empty or contains a forbidden character');

  return [
    'run',
    '--rm',
    '--name', o.name,
    '--network', o.network,
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', '256',
    '--memory', memory,
    '--cpus', cpus,
    '--user', '65532:65532',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m',
    '--mount', `type=bind,source=${normalizeHostPath(o.outDir)},target=/out`,
    // Secret: name only. The value travels in the docker CLI's environment.
    '-e', 'GIT_AUTH_HEADER',
    '-e', `CLONE_REPO=${o.repo}`,
    '-e', `CLONE_SHA=${o.sha}`,
    '-e', `CLONE_BASE_URL=${o.baseUrl}`,
    '-e', `CLONE_HISTORY=${o.history ? '1' : '0'}`,
    '-e', `CLONE_MAX_COMMITS=${o.maxCommits}`,
    // The image ENTRYPOINT is /usr/local/bin/clone.sh; no command.
    o.image,
  ];
}

/**
 * Environment for the docker CLI process. It must contain the secret header, and should not carry the worker's
 * other secrets (S3 keys, Redis URL, GitHub app settings) into a child process that does not need them.
 * DOCKER_* variables are kept (they locate the daemon). Everything else of the parent is kept except names that
 * look secret.
 */
export function dockerCliEnv(parent: NodeJS.ProcessEnv, authHeader: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(parent)) {
    if (v === undefined) continue;
    const upper = k.toUpperCase();
    if (!upper.startsWith('DOCKER_') && /^(S3_|REDIS_|GITHUB_|API_INTERNAL)/.test(upper)) continue;
    if (!upper.startsWith('DOCKER_') && /(SECRET|TOKEN|PASSWORD|PRIVATE_KEY|ACCESS_KEY|API_KEY)/.test(upper)) continue;
    env[k] = v;
  }
  env.GIT_AUTH_HEADER = authHeader;
  return env;
}

export interface CloneRunOptions {
  dockerBin: string;
  args: string[];
  /** Must come from dockerCliEnv. */
  env: NodeJS.ProcessEnv;
  name: string;
  timeoutMs: number;
  spawnImpl?: typeof spawn;
}

/**
 * Runs the clone container under a hard wall-clock limit (the named container is killed on timeout, because
 * killing the docker CLI alone does not stop it). All stdio is discarded: git's output derives from the
 * remote repository and may contain URLs. Resolves with the exit code; rejects only if docker cannot start.
 */
export function runCloneContainer(o: CloneRunOptions): Promise<{ exitCode: number; timedOut: boolean }> {
  const spawnFn = o.spawnImpl ?? spawn;
  return new Promise((resolveRun, rejectRun) => {
    let timedOut = false;
    let settled = false;
    const child = spawnFn(o.dockerBin, o.args, { shell: false, env: o.env, stdio: 'ignore' });
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        // The kill command carries only the container name (no env needed, no secret).
        spawnFn(o.dockerBin, ['kill', o.name], { shell: false, stdio: 'ignore' }).on('error', () => undefined);
      } catch {
        /* the container may already be gone */
      }
    }, o.timeoutMs);
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    child.on('error', () => done(() => rejectRun(new ContainerError('unreachable', 'could not run the docker CLI'))));
    child.on('close', (code) => done(() => resolveRun({ exitCode: code ?? 137, timedOut })));
  });
}

// ---------------------------------------------------------------------------------------------------------
// clone-status.json
// ---------------------------------------------------------------------------------------------------------

const CloneStatusSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    history: z.enum(['ok', 'none', 'failed']),
    historyTruncated: z.boolean(),
    commitCount: z.number().int().min(0).max(10_000_000),
  }),
  z.object({ status: z.literal('error'), reason: z.enum(['bad_input', 'fetch_failed', 'too_large', 'checkout_failed']) }),
]);

const CLONE_FAILURE_MESSAGE: Record<string, string> = {
  bad_input: 'The repository details were not valid',
  fetch_failed: 'Could not fetch the repository at the pinned commit',
  too_large: 'The repository is larger than the allowed size',
  checkout_failed: 'Could not read the files of the pinned commit',
};

/** Largest history bundle we accept and store (the clone script enforces the same cap). */
export const MAX_HISTORY_BUNDLE_BYTES = 1024 * 1048576;

/** A git bundle starts with '# v2 git bundle' or '# v3 git bundle'. Cheap sanity check before we store it. */
async function looksLikeBundle(path: string): Promise<{ ok: boolean; size: number }> {
  try {
    const st = await lstat(path);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_HISTORY_BUNDLE_BYTES) return { ok: false, size: 0 };
    const fh = await open(path, 'r');
    try {
      const buf = Buffer.alloc(16);
      const { bytesRead } = await fh.read(buf, 0, 16, 0);
      return { ok: /^# v[23] git bundle/.test(buf.subarray(0, bytesRead).toString('latin1')), size: st.size };
    } finally {
      await fh.close();
    }
  } catch {
    return { ok: false, size: 0 };
  }
}

// ---------------------------------------------------------------------------------------------------------
// Antivirus (ClamAV image of workers/clamav, run through the generic hardened scanner runner)
// ---------------------------------------------------------------------------------------------------------

const AvResultSchema = z.object({ result: z.enum(['clean', 'infected', 'error']) }).passthrough();
type AvOutcome = { result: 'clean' } | { result: 'infected' } | { result: 'error' };

async function runAntivirus(
  deps: Pick<GithubIngestDeps, 'runScanner' | 'newId'>,
  cfg: GithubIngestRuntimeConfig,
  treeDir: string,
  avDir: string,
): Promise<AvOutcome> {
  let run: { exitCode: number };
  try {
    run = await deps.runScanner({
      image: cfg.CLAMAV_IMAGE,
      name: `audit-gh-av-${deps.newId().slice(0, 12)}`,
      targetDir: treeDir, // mounted read-only at /scan, no network
      outDir: avDir, // scan.sh writes /out/av.json
      extraMounts: [{ host: resolve(cfg.CLAMAV_DB_DIR), container: '/db' }],
      // Unverified: ClamAV loads its signature DB into memory (the ZIP path also uses 1 GiB). 2g leaves headroom.
      memory: '2g',
      timeoutMs: 10 * 60 * 1000,
      signal: new AbortController().signal,
      dockerBin: cfg.DOCKER_BIN,
    });
  } catch {
    return { result: 'error' };
  }
  // scan.sh always exits 0; the verdict is in av.json. Any ambiguity is an error, never "clean".
  if (run.exitCode !== 0) return { result: 'error' };
  try {
    const parsed = AvResultSchema.safeParse(JSON.parse(await readFile(join(avDir, 'av.json'), 'utf8')));
    return parsed.success ? { result: parsed.data.result } : { result: 'error' };
  } catch {
    return { result: 'error' };
  }
}

// ---------------------------------------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------------------------------------

/** Everything with side effects is injectable so the pipeline is testable with fakes. */
export interface GithubIngestDeps {
  config: GithubIngestRuntimeConfig;
  api: GithubInternalApi;
  s3: Pick<S3Client, 'send'>;
  runClone: (o: CloneRunOptions) => Promise<{ exitCode: number; timedOut: boolean }>;
  runScanner: (o: RunScannerOpts) => Promise<{ exitCode: number; durationMs: number; stderrTail: string }>;
  scanTree: typeof scanTree;
  pack: typeof packAcceptedFiles;
  newId: () => string;
  /** Environment of this process, the base for the docker CLI environment. */
  parentEnv: NodeJS.ProcessEnv;
}

export function defaultDeps(config: GithubIngestRuntimeConfig, api: GithubInternalApi, s3: Pick<S3Client, 'send'>): GithubIngestDeps {
  return {
    config,
    api,
    s3,
    runClone: runCloneContainer,
    runScanner: runScannerContainer,
    scanTree,
    pack: packAcceptedFiles,
    newId: randomUUID,
    parentEnv: process.env,
  };
}

/**
 * Runs the pipeline in `tmp` (a fresh 0700 directory owned by the caller, removed by the caller).
 * Returns the body to POST. Never throws for repository problems; infrastructure failures are also turned into
 * an 'error' body with a fixed message, so the API always learns the outcome. `uploaded` collects the object keys
 * written to S3 so the caller can delete them if the result cannot be delivered.
 */
export async function processGithubIngest(
  data: ValidJobData,
  deps: GithubIngestDeps,
  tmp: string,
  uploaded: string[] = [],
): Promise<GithubIngestResultRequest> {
  const { config: cfg } = deps;
  const base = { projectId: data.projectId, commitSha: data.commitSha };
  const fail = (errorMessage: string): GithubIngestResultRequest => ({ ...base, status: 'error', avResult: 'not_run', errorMessage });

  try {
    // 1. Clone token (secret, memory only).
    let token: string;
    try {
      token = (await deps.api.fetchCloneToken(data.projectId)).token;
    } catch {
      return fail('Could not get repository access from GitHub');
    }

    // 2. Clone container. 0o777 so the container's unprivileged uid (65532) can write (the parent tmp is 0o700).
    const cloneOut = join(tmp, 'clone');
    await mkdir(cloneOut, { mode: 0o777 });
    await chmod(cloneOut, 0o777);
    const wantHistory = data.includeHistory ?? data.wantHistory ?? cfg.GITHUB_HISTORY_ENABLED;
    const name = `audit-gh-clone-${deps.newId().slice(0, 12)}`;
    let run: { exitCode: number; timedOut: boolean };
    try {
      // base64 of 'x-access-token:<token>' is how GitHub accepts an installation token for git over HTTPS.
      // (Unverified here; it is the documented form used by CI checkout actions.)
      const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64')}`;
      run = await deps.runClone({
        dockerBin: cfg.DOCKER_BIN,
        args: buildCloneArgs({
          image: cfg.GITHUB_CLONE_IMAGE,
          name,
          outDir: cloneOut,
          network: cfg.GITHUB_CLONE_DOCKER_NETWORK,
          repo: data.repoFullName,
          sha: data.commitSha,
          baseUrl: cfg.GITHUB_CLONE_BASE_URL,
          history: wantHistory,
          maxCommits: cfg.GITHUB_HISTORY_MAX_COMMITS,
        }),
        env: dockerCliEnv(deps.parentEnv, header),
        name,
        timeoutMs: cfg.GITHUB_CLONE_TIMEOUT_SECONDS * 1000,
      });
    } catch {
      return fail('Could not start the repository download');
    }
    if (run.timedOut) return fail('The repository download took too long');
    if (run.exitCode !== 0) return fail('The repository download failed');

    let status: z.infer<typeof CloneStatusSchema>;
    try {
      const parsed = CloneStatusSchema.safeParse(JSON.parse(await readFile(join(cloneOut, 'clone-status.json'), 'utf8')));
      if (!parsed.success) return fail('The repository download produced an invalid result');
      status = parsed.data;
    } catch {
      return fail('The repository download produced no result');
    }
    if (status.status === 'error') return fail(CLONE_FAILURE_MESSAGE[status.reason] ?? 'The repository download failed');

    // 3. Tree safety walk + manifest.
    const treeDir = join(cloneOut, 'tree');
    const tree = await deps.scanTree(treeDir);
    if (tree.manifest.status === 'rejected') {
      return { ...base, status: 'rejected', manifest: tree.manifest, avResult: 'not_run' };
    }
    if (!tree.manifest.contentHash) return fail('The file check produced no content hash');

    // 4. Antivirus over the tree. av dir is separate so the container's only writable mount holds only av.json.
    const avDir = join(tmp, 'av');
    await mkdir(avDir, { mode: 0o777 });
    await chmod(avDir, 0o777);
    const av = await runAntivirus(deps, cfg, treeDir, avDir);
    if (av.result === 'error') return fail('The antivirus check could not finish');
    if (av.result === 'infected') {
      // Do not forward the file list of an infected tree, and do not store anything (the history bundle is
      // never uploaded either).
      const rejectedManifest: IngestManifest = {
        status: 'rejected',
        rejection: { code: 'malware_detected' },
        stats: tree.manifest.stats,
        files: [],
      };
      return { ...base, status: 'rejected', manifest: rejectedManifest, avResult: 'infected' };
    }

    // 5. Pack the accepted files and upload. Keys come from trusted ids only; the bundle shares the snapshot id.
    const snapshotId = deps.newId();
    const tarPath = join(tmp, 'snapshot.tar.gz');
    await deps.pack(treeDir, tarPath, tree.files);
    const tarSize = (await lstat(tarPath)).size;
    const snapshotKey = `tenants/${data.orgId}/snapshots/${snapshotId}.tar.gz`;
    await deps.s3.send(
      new PutObjectCommand({
        Bucket: cfg.S3_BUCKET_WORKSPACES,
        Key: snapshotKey,
        Body: createReadStream(tarPath),
        ContentLength: tarSize,
        ContentType: 'application/gzip',
      }),
    );
    uploaded.push(snapshotKey);

    // 6. History bundle, only if the clone produced a valid one. A missing or invalid bundle is NOT an error:
    //    the snapshot is still good and the history check simply stays "not assessed".
    let history: { bundleObjectKey: string; commitCount: number; truncated: boolean } | null = null;
    if (wantHistory && status.history === 'ok') {
      const bundlePath = join(cloneOut, 'history.bundle');
      const b = await looksLikeBundle(bundlePath);
      if (b.ok) {
        const bundleKey = `tenants/${data.orgId}/snapshots/${snapshotId}.history.bundle`;
        await deps.s3.send(
          new PutObjectCommand({
            Bucket: cfg.S3_BUCKET_WORKSPACES,
            Key: bundleKey,
            Body: createReadStream(bundlePath),
            ContentLength: b.size,
            ContentType: 'application/octet-stream',
          }),
        );
        uploaded.push(bundleKey);
        history = { bundleObjectKey: bundleKey, commitCount: status.commitCount, truncated: status.historyTruncated };
      }
    }

    return {
      ...base,
      status: 'accepted',
      manifest: tree.manifest,
      snapshot: {
        objectKey: snapshotKey,
        contentHash: tree.manifest.contentHash,
        fileCount: tree.manifest.stats.fileCount,
        totalBytes: tree.manifest.stats.totalBytes,
      },
      history,
      avResult: 'clean',
    };
  } catch {
    // Anything unexpected (disk full, S3 down, a bug). The text is fixed on purpose: error messages from fs or
    // the SDK can contain paths, and nothing here may echo repository-derived or secret text.
    return fail('Something went wrong on our side while importing the repository');
  }
}

/** Deletes objects uploaded for a result that could not be delivered. Best effort; never throws. */
async function deleteUploaded(deps: GithubIngestDeps, keys: string[]): Promise<void> {
  for (const Key of keys) {
    try {
      await deps.s3.send(new DeleteObjectCommand({ Bucket: deps.config.S3_BUCKET_WORKSPACES, Key }));
    } catch {
      logError('could not delete orphaned upload', { reason: 'github-ingest' });
    }
  }
}

/**
 * BullMQ handler. `apiFor` builds the per-job API client (the worker token is per job).
 * Retry behaviour: an 'error' RESULT is delivered and the job succeeds (the API records the failure). If the
 * result cannot be delivered, uploaded objects are removed and the job throws so BullMQ can retry.
 */
export async function handleGithubIngestJob(
  job: Pick<Job<GithubIngestJobData>, 'id' | 'data'>,
  mk: (token: string) => GithubIngestDeps,
): Promise<void> {
  const parsed = JobDataSchema.safeParse(job.data);
  if (!parsed.success) {
    // Cannot even address a result. Retrying will not help.
    logError('github ingest job has invalid data', { jobId: job.id });
    throw new UnrecoverableError('invalid github ingest job data');
  }
  const data = parsed.data;
  const deps = mk(data.workerToken);
  const started = Date.now();
  await mkdir(resolve(deps.config.AUDIT_TMP_DIR), { recursive: true, mode: 0o700 });
  const tmp = await mkdtemp(join(resolve(deps.config.AUDIT_TMP_DIR), 'ghingest-'));
  await chmod(tmp, 0o700);
  const uploaded: string[] = [];
  let status = 'unknown';
  try {
    const result = await processGithubIngest(data, deps, tmp, uploaded);
    status = result.status;
    try {
      await deps.api.postIngestResult(result);
    } catch (e) {
      await deleteUploaded(deps, uploaded);
      if (e instanceof ApiError) throw new UnrecoverableError(`API rejected the ingest result (status ${e.status})`);
      throw new Error('Could not deliver the github ingest result');
    }
  } finally {
    // Files written by the container may be owned by another uid; see the README of the ingest worker.
    await rm(tmp, { recursive: true, force: true }).catch(() => logError('tmp cleanup failed', { jobId: job.id }));
    // Ids, status and duration only: never repository file names, content or tokens.
    log('github ingest finished', {
      jobId: job.id,
      projectId: data.projectId,
      commit: data.commitSha.slice(0, 7),
      status,
      ms: Date.now() - started,
    });
  }
}

/** Wiring for main.ts (see the integration notes). The caller owns `connection` and `s3`. */
export function startGithubIngestWorker(o: {
  cfg: GithubIngestConfig;
  connection: Redis;
  s3: S3Client;
}): Worker<GithubIngestJobData> {
  const worker = new Worker<GithubIngestJobData>(
    GITHUB_INGEST_QUEUE,
    (job) =>
      handleGithubIngestJob(job, (token) =>
        defaultDeps(o.cfg, createGithubInternalApi({ baseUrl: o.cfg.API_INTERNAL_URL, token }), o.s3),
      ),
    { connection: o.connection, concurrency: o.cfg.GITHUB_INGEST_CONCURRENCY },
  );
  worker.on('failed', (job, e) => logError('job failed', { queue: GITHUB_INGEST_QUEUE, jobId: job?.id, error: e.name }));
  return worker;
}
