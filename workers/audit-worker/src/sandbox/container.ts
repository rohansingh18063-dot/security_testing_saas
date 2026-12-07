import { spawn, type ChildProcess } from 'node:child_process';

/**
 * Generic hardened scanner container runner.
 *
 * The docker flags mirror scripts/run-scanner.sh. The scanned workspace is mounted READ-ONLY,
 * the container has no network and never executes scanned code. Everything is spawned with an
 * argument array and shell:false, so no value is ever parsed by a shell.
 */

export type ContainerErrorKind =
  /** The docker CLI is missing or the daemon cannot be reached (an infrastructure problem). */
  | 'unreachable'
  /** The wall-clock limit (timeoutMs) expired and the container was killed. */
  | 'timeout'
  /** The caller's AbortSignal fired (job timeout or user cancel) and the container was killed. */
  | 'aborted'
  /** Refused to start: an option failed validation. */
  | 'invalid_option';

export class ContainerError extends Error {
  constructor(
    readonly kind: ContainerErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'ContainerError';
  }
}

export interface ScannerArgsOpts {
  image: string;
  name: string;
  targetDir: string;
  outDir: string;
  /** Extra mounts. Always read-only. */
  extraMounts?: { host: string; container: string }[];
  /** Existing docker named volumes, mounted read-only (e.g. the Trivy DB volume from scripts/trivy-db-to-volume.sh). */
  volumeMounts?: { volume: string; container: string }[];
  /**
   * Container path for a fresh anonymous scratch volume (writable, on the docker VM's own disk, deleted
   * with the container by --rm). Trivy puts its private DB copy here: much faster than the host bind mount.
   */
  scratchTarget?: string;
  memory?: string;
  cpus?: string;
  /** Size of the /tmp tmpfs (same format as memory). Default 256m. Trivy copies its DB there, so it asks for more. */
  tmpfsSize?: string;
  /**
   * Optional arguments for the image ENTRYPOINT (e.g. ['config'] to start the trivy image in config mode).
   * Appended AFTER the image name, each as its own argv element; nothing is concatenated or shell-parsed.
   */
  command?: string[];
}

export interface RunScannerOpts extends ScannerArgsOpts {
  timeoutMs: number;
  signal: AbortSignal;
  /** Defaults to 'docker' (config DOCKER_BIN). */
  dockerBin?: string;
  /** Test seam. */
  spawnImpl?: typeof spawn;
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9_.:/@-]{0,255}$/;
const LIMIT_RE = /^[0-9]+(\.[0-9]+)?[kmgKMG]?$/;
const CONTAINER_PATH_RE = /^\/[A-Za-z0-9_./-]*$/;
const MAX_COMMAND_ARGS = 16;
const MAX_COMMAND_ARG_LEN = 256;
// Control characters (incl. NUL and newlines) are never legitimate in a command argument.
// eslint-disable-next-line no-control-regex
const COMMAND_FORBIDDEN_RE = /[\u0000-\u001f\u007f]/;

/**
 * Docker Desktop on Windows accepts a bind source such as C:/dir/sub. Drive-letter paths are
 * normalised to forward slashes there; other paths and platforms pass through unchanged.
 */
export function normalizeHostPath(p: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32' && /^[A-Za-z]:[\\/]/.test(p)) {
    return p[0]!.toUpperCase() + ':' + p.slice(2).replaceAll('\\', '/');
  }
  return p;
}

/** --mount is comma-separated key=value; a comma or newline in a host path would inject options. */
function checkHostPath(p: string, what: string): string {
  if (p.length === 0 || /[,\n\r\0]/.test(p)) {
    throw new ContainerError('invalid_option', `${what} path is empty or contains a forbidden character`);
  }
  return normalizeHostPath(p);
}

/**
 * Pure builder for the `docker run` argv. Every user-controlled value (name, image, paths, limits)
 * is validated and ends up inside its own array element.
 */
export function buildScannerArgs(o: ScannerArgsOpts): string[] {
  if (!NAME_RE.test(o.name)) throw new ContainerError('invalid_option', 'invalid container name');
  if (!IMAGE_RE.test(o.image)) throw new ContainerError('invalid_option', 'invalid image reference');
  const memory = o.memory ?? '1g';
  const cpus = o.cpus ?? '1';
  if (!LIMIT_RE.test(memory)) throw new ContainerError('invalid_option', 'invalid memory limit');
  if (!LIMIT_RE.test(cpus)) throw new ContainerError('invalid_option', 'invalid cpu limit');
  const tmpfsSize = o.tmpfsSize ?? '256m';
  if (!LIMIT_RE.test(tmpfsSize)) throw new ContainerError('invalid_option', 'invalid tmpfs size');

  const args = [
    'run',
    '--rm',
    '--name', o.name,
    '--network', 'none',
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', '256',
    '--memory', memory,
    '--cpus', cpus,
    '--user', '65532:65532',
    '--tmpfs', `/tmp:rw,noexec,nosuid,size=${tmpfsSize}`,
    '--mount', `type=bind,source=${checkHostPath(o.targetDir, 'target')},target=/scan,readonly`,
    '--mount', `type=bind,source=${checkHostPath(o.outDir, 'output')},target=/out`,
  ];
  const used = new Set<string>(['/scan', '/out', '/tmp', '/']);
  const checkTarget = (t: string): string => {
    if (!CONTAINER_PATH_RE.test(t) || used.has(t)) throw new ContainerError('invalid_option', 'invalid extra mount target');
    used.add(t);
    return t;
  };
  for (const m of o.extraMounts ?? []) {
    const target = checkTarget(m.container);
    args.push('--mount', `type=bind,source=${checkHostPath(m.host, 'extra mount')},target=${target},readonly`);
  }
  for (const v of o.volumeMounts ?? []) {
    if (!NAME_RE.test(v.volume)) throw new ContainerError('invalid_option', 'invalid volume name');
    args.push('--mount', `type=volume,source=${v.volume},target=${checkTarget(v.container)},readonly`);
  }
  if (o.scratchTarget !== undefined) {
    // No source = anonymous volume: private to this container, removed with it.
    args.push('--mount', `type=volume,target=${checkTarget(o.scratchTarget)}`);
  }
  // The image ENTRYPOINT is the scanner. Optional command elements follow the image (docker treats
  // everything after the image as the command), so they can never become docker options.
  const command = o.command ?? [];
  if (command.length > MAX_COMMAND_ARGS) throw new ContainerError('invalid_option', 'too many command arguments');
  for (const c of command) {
    if (typeof c !== 'string' || c.length === 0 || c.length > MAX_COMMAND_ARG_LEN || COMMAND_FORBIDDEN_RE.test(c)) {
      throw new ContainerError('invalid_option', 'invalid command argument');
    }
  }
  args.push(o.image, ...command);
  return args;
}

const STDERR_TAIL_BYTES = 4096;
/** Grace between `docker kill` and force-killing the CLI client if it does not exit. */
const KILL_GRACE_MS = 10_000;

/**
 * Runs the container under a hard wall-clock limit. On timeout or abort the NAMED container is
 * killed explicitly (killing the docker CLI client alone does not stop it).
 * Resolves with the exit code; rejects with ContainerError for timeout, abort and spawn failure.
 */
export function runScannerContainer(o: RunScannerOpts): Promise<{ exitCode: number; durationMs: number; stderrTail: string }> {
  const dockerBin = o.dockerBin ?? 'docker';
  const spawnFn = o.spawnImpl ?? spawn;
  const args = buildScannerArgs(o); // throws before anything is spawned
  const started = Date.now();

  if (o.signal.aborted) return Promise.reject(new ContainerError('aborted', 'scan aborted before start'));

  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawnFn(dockerBin, args, { shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch {
      reject(new ContainerError('unreachable', 'could not start the docker CLI'));
      return;
    }

    let tail = '';
    child.stderr?.on('data', (chunk: Buffer | string) => {
      tail = (tail + chunk.toString()).slice(-STDERR_TAIL_BYTES);
    });

    let stopReason: 'timeout' | 'aborted' | null = null;
    let settled = false;
    let graceTimer: NodeJS.Timeout | undefined;

    const finish = (fn: () => void) => {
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
      // Explicit kill by name; errors are ignored (the container may already be gone).
      try {
        const k = spawnFn(dockerBin, ['kill', o.name], { shell: false, stdio: 'ignore' });
        k.on('error', () => undefined);
      } catch {
        /* ignore */
      }
      // Fallback if the CLI client hangs after the kill.
      graceTimer = setTimeout(() => {
        child.kill('SIGKILL');
        finish(() => reject(new ContainerError(why, why === 'timeout' ? 'scanner timed out' : 'scan aborted')));
      }, KILL_GRACE_MS);
    };

    const wallClock = setTimeout(() => stop('timeout'), o.timeoutMs);
    const onAbort = () => stop('aborted');
    o.signal.addEventListener('abort', onAbort, { once: true });

    child.on('error', () => finish(() => reject(new ContainerError('unreachable', 'could not run the docker CLI'))));
    child.on('close', (code) => {
      finish(() => {
        if (stopReason) {
          reject(new ContainerError(stopReason, stopReason === 'timeout' ? 'scanner timed out' : 'scan aborted'));
        } else {
          // A signal-terminated CLI has code null; report it as a failure code, never as success.
          resolve({ exitCode: code ?? 137, durationMs: Date.now() - started, stderrTail: tail });
        }
      });
    });
  });
}

interface DockerResult {
  code: number;
  stdout: string;
  stderr: string;
}

const DAEMON_DOWN_RE = /cannot connect to the docker daemon|is the docker daemon running|error during connect|docker daemon is not running/i;

/** True when docker's stderr says the daemon cannot be reached (used by callers mapping exit code 125). */
export function isDaemonUnreachable(stderr: string): boolean {
  return DAEMON_DOWN_RE.test(stderr);
}

/** Output-collecting docker call for short inspect commands. Rejects with ContainerError('unreachable'). */
function dockerExec(dockerBin: string, args: string[], spawnFn: typeof spawn): Promise<DockerResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawnFn(dockerBin, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      reject(new ContainerError('unreachable', 'could not start the docker CLI'));
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (c: Buffer | string) => (stdout = (stdout + c.toString()).slice(-8192)));
    child.stderr?.on('data', (c: Buffer | string) => (stderr = (stderr + c.toString()).slice(-8192)));
    child.on('error', () => reject(new ContainerError('unreachable', 'could not run the docker CLI')));
    child.on('close', (code) => {
      if (code !== 0 && isDaemonUnreachable(stderr)) {
        reject(new ContainerError('unreachable', 'docker daemon is not reachable'));
      } else {
        resolve({ code: code ?? 1, stdout, stderr });
      }
    });
  });
}

export interface DockerOpts {
  dockerBin?: string;
  spawnImpl?: typeof spawn;
}

/** True when the image exists locally; false when docker says it does not. Throws ContainerError('unreachable') if docker is down. */
export async function imageExists(image: string, d: DockerOpts = {}): Promise<boolean> {
  if (!IMAGE_RE.test(image)) throw new ContainerError('invalid_option', 'invalid image reference');
  const r = await dockerExec(d.dockerBin ?? 'docker', ['image', 'inspect', '--format', '{{.Id}}', image], d.spawnImpl ?? spawn);
  return r.code === 0;
}

/** Reads one image label; null when the image or the label is absent. */
export async function getImageLabel(image: string, label: string, d: DockerOpts = {}): Promise<string | null> {
  if (!IMAGE_RE.test(image)) throw new ContainerError('invalid_option', 'invalid image reference');
  // The label name is placed inside a Go template, so restrict it to plain label characters.
  if (!/^[A-Za-z0-9._-]+$/.test(label)) throw new ContainerError('invalid_option', 'invalid label name');
  const r = await dockerExec(
    d.dockerBin ?? 'docker',
    ['image', 'inspect', '--format', `{{index .Config.Labels "${label}"}}`, image],
    d.spawnImpl ?? spawn,
  );
  if (r.code !== 0) return null;
  const v = r.stdout.trim();
  return v === '' || v === '<no value>' ? null : v;
}
