import { spawn, type ChildProcess } from 'node:child_process';
import { ContainerError, normalizeHostPath } from '../../sandbox/container.js';

/**
 * Docker runner for LIVE containers (Lighthouse, ZAP baseline, Playwright+axe, k6).
 *
 * Why not sandbox/container.ts: that builder always passes --network none and mounts a scanned workspace. Live
 * containers are the opposite: no workspace at all (they never see customer code), and network access to exactly one
 * target. Network scope is enforced in layers (all must hold):
 *   1. the 5a guard resolved the host and pinned ONE ip; the container gets `--add-host host:ip` so the name resolves
 *      only to that address (no second DNS answer, no rebinding),
 *   2. the container joins the operator-provisioned egress network (LIVE_EGRESS_NETWORK) whose firewall drops private,
 *      loopback, link-local and metadata ranges (integration note "Egress network"),
 *   3. the tool itself is told to refuse other hosts (Chromium host-resolver-rules, page.route, k6 redirects: 0),
 *   4. the container is read-only, capless, non-root, resource limited and holds no secret or credential.
 * Every value is validated and ends up as its own argv element; spawn uses shell:false.
 */

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9_.:/@-]{0,255}$/;
const LIMIT_RE = /^[0-9]+(\.[0-9]+)?[kmgKMG]?$/;
const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const IP_RE = /^[0-9a-fA-F:.]{2,45}$/;
const USER_RE = /^[0-9]{1,6}:[0-9]{1,6}$/;
const ENV_KEY_RE = /^[A-Z][A-Z0-9_]{0,40}$/;
const CONTAINER_PATH_RE = /^\/[A-Za-z0-9_./-]*$/;
// eslint-disable-next-line no-control-regex
const FORBIDDEN_VALUE_RE = /[\u0000-\u001f\u007f]/;
/** Env names that would let a caller weaken the container or load code. Refused outright. */
const BLOCKED_ENV = /^(LD_|DOCKER_|NODE_OPTIONS$|PATH$|HOME$)/;

export interface LiveContainerOpts {
  image: string;
  name: string;
  /** Operator-provisioned docker network with the egress firewall. */
  network: string;
  /** Target host name (from the lease) and the ONE ip the guard approved for it. */
  host: string;
  pinnedIp: string;
  /** Host directory for the tool's output (bind-mounted read-write at outTarget). Contains nothing but tool output. */
  outDir: string;
  outTarget?: string;
  /** Environment for the tool: fixed keys, validated values. */
  env: Record<string, string>;
  user?: string;
  memory?: string;
  cpus?: string;
  pidsLimit?: number;
  tmpfsSize?: string;
  /** Extra tmpfs mount for a tool that needs a writable home (Chromium profile, ZAP home). */
  homeTmpfs?: string;
  shmSize?: string;
  /** Optional arguments after the image (appended as separate argv elements). */
  command?: string[];
}

export function buildLiveContainerArgs(o: LiveContainerOpts): string[] {
  const bad = (m: string): never => {
    throw new ContainerError('invalid_option', m);
  };
  if (!NAME_RE.test(o.name)) bad('invalid container name');
  if (!IMAGE_RE.test(o.image)) bad('invalid image reference');
  if (!NAME_RE.test(o.network) || o.network === 'host' || o.network === 'none') bad('invalid network (must be the egress network)');
  if (!HOST_RE.test(o.host) || /^[0-9.]+$/.test(o.host) || /\.[0-9]+$/.test(o.host)) bad('invalid target host (IP literals and numeric TLDs are refused)');
  if (!IP_RE.test(o.pinnedIp)) bad('invalid pinned ip');
  const user = o.user ?? '65532:65532';
  if (!USER_RE.test(user) || user.startsWith('0:')) bad('invalid user (root is refused)');
  const memory = o.memory ?? '1g';
  const cpus = o.cpus ?? '1';
  const tmpfsSize = o.tmpfsSize ?? '256m';
  for (const [v, w] of [[memory, 'memory'], [cpus, 'cpus'], [tmpfsSize, 'tmpfs size'], [o.shmSize ?? '64m', 'shm size']] as const) {
    if (!LIMIT_RE.test(v)) bad(`invalid ${w}`);
  }
  const pids = o.pidsLimit ?? 512; // Chromium forks a lot
  if (!Number.isInteger(pids) || pids < 16 || pids > 2048) bad('invalid pids limit');
  const outTarget = o.outTarget ?? '/out';
  if (!CONTAINER_PATH_RE.test(outTarget) || outTarget === '/') bad('invalid output target');
  if (o.outDir.length === 0 || /[,\n\r\0]/.test(o.outDir)) bad('output path is empty or contains a forbidden character');

  const args = [
    'run',
    '--rm',
    '--name', o.name,
    '--network', o.network,
    '--add-host', `${o.host}:${o.pinnedIp}`,
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', String(pids),
    '--memory', memory,
    '--cpus', cpus,
    '--shm-size', o.shmSize ?? '64m',
    '--user', user,
    '--tmpfs', `/tmp:rw,noexec,nosuid,size=${tmpfsSize}`,
    '--mount', `type=bind,source=${normalizeHostPath(o.outDir)},target=${outTarget}`,
  ];
  if (o.homeTmpfs !== undefined) {
    if (!CONTAINER_PATH_RE.test(o.homeTmpfs) || o.homeTmpfs === outTarget || o.homeTmpfs === '/tmp') bad('invalid home tmpfs path');
    // noexec: nothing downloaded or written at run time can be executed.
    args.push('--tmpfs', `${o.homeTmpfs}:rw,noexec,nosuid,size=256m,uid=${user.split(':')[0]},gid=${user.split(':')[1]}`);
  }
  for (const [k, v] of Object.entries(o.env)) {
    if (!ENV_KEY_RE.test(k) || BLOCKED_ENV.test(k)) bad('invalid environment name');
    if (typeof v !== 'string' || v.length > 4000 || FORBIDDEN_VALUE_RE.test(v)) bad('invalid environment value');
    args.push('-e', `${k}=${v}`);
  }
  const command = o.command ?? [];
  if (command.length > 16) bad('too many command arguments');
  for (const c of command) if (c.length === 0 || c.length > 256 || FORBIDDEN_VALUE_RE.test(c)) bad('invalid command argument');
  args.push(o.image, ...command);
  return args;
}

export interface RunLiveContainerOpts extends LiveContainerOpts {
  timeoutMs: number;
  /** Aborted by the kill switch, heartbeat loss, job cancel or timeout of the job. The named container is killed. */
  signal: AbortSignal;
  dockerBin?: string;
  spawnImpl?: typeof spawn;
}

const KILL_GRACE_MS = 10_000;

/**
 * Runs the container under a hard wall-clock limit; on timeout/abort the NAMED container is killed explicitly
 * (killing the docker CLI alone would not stop it). Resolves with the exit code; rejects with ContainerError.
 * stdout is ignored and stderr is not kept: output from a live target must not reach logs.
 */
export function runLiveContainer(o: RunLiveContainerOpts): Promise<{ exitCode: number; durationMs: number }> {
  const dockerBin = o.dockerBin ?? 'docker';
  const spawnFn = o.spawnImpl ?? spawn;
  const args = buildLiveContainerArgs(o); // throws before anything is spawned
  const started = Date.now();
  if (o.signal.aborted) return Promise.reject(new ContainerError('aborted', 'live run aborted before start'));

  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawnFn(dockerBin, args, { shell: false, stdio: ['ignore', 'ignore', 'ignore'] });
    } catch {
      reject(new ContainerError('unreachable', 'could not start the docker CLI'));
      return;
    }
    let stopReason: 'timeout' | 'aborted' | null = null;
    let settled = false;
    let graceTimer: NodeJS.Timeout | undefined;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(wallClock);
      clearTimeout(graceTimer);
      o.signal.removeEventListener('abort', onAbort);
      fn();
    };
    const stop = (why: 'timeout' | 'aborted') => {
      if (stopReason) return;
      stopReason = why;
      try {
        const k = spawnFn(dockerBin, ['kill', o.name], { shell: false, stdio: 'ignore' });
        k.on('error', () => undefined);
      } catch {
        /* the container may already be gone */
      }
      graceTimer = setTimeout(() => {
        child.kill('SIGKILL');
        done(() => reject(new ContainerError(why, why === 'timeout' ? 'live tool timed out' : 'live run aborted')));
      }, KILL_GRACE_MS);
    };
    const wallClock = setTimeout(() => stop('timeout'), o.timeoutMs);
    const onAbort = () => stop('aborted');
    o.signal.addEventListener('abort', onAbort, { once: true });
    child.on('error', () => done(() => reject(new ContainerError('unreachable', 'could not run the docker CLI'))));
    child.on('close', (code) =>
      done(() => {
        if (stopReason) reject(new ContainerError(stopReason, stopReason === 'timeout' ? 'live tool timed out' : 'live run aborted'));
        else resolve({ exitCode: code ?? 137, durationMs: Date.now() - started });
      }),
    );
  });
}
