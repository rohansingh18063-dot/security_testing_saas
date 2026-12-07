import { SANDBOX_LIMITS } from '@audit/shared';

/** What the runner asks a runtime to start. All sizes are bytes, all times seconds, after clamping. */
export interface ContainerSpec {
  /** Used only to name/label the container so cleanup can find it. */
  runId: string;
  image: string;
  network: { mode: 'none' } | { mode: 'registry_proxy'; networkName: string; proxyUrl: string };
  memoryBytes: number;
  cpus: number;
  pids: number;
  workDiskBytes: number;
  tmpDiskBytes: number;
  totalWallClockSeconds: number;
  seccompProfilePath: string;
  apparmorProfile: string | null;
  /** 'gvisor' adds --runtime=runsc. */
  runtime: 'docker' | 'gvisor';
}

/** Clamp a request DOWN to the hard ceilings. Never raises anything, never accepts NaN/negative. */
export function clampSpec<T extends Pick<ContainerSpec, 'memoryBytes' | 'cpus' | 'pids' | 'workDiskBytes' | 'tmpDiskBytes' | 'totalWallClockSeconds'>>(spec: T): T {
  const lim = (v: number, max: number, min = 1): number => (Number.isFinite(v) && v >= min ? Math.min(v, max) : max);
  return {
    ...spec,
    memoryBytes: lim(spec.memoryBytes, SANDBOX_LIMITS.memoryBytes, 64 * 1024 ** 2),
    cpus: lim(spec.cpus, SANDBOX_LIMITS.cpus, 0.1),
    pids: Math.floor(lim(spec.pids, SANDBOX_LIMITS.pids)),
    workDiskBytes: Math.floor(lim(spec.workDiskBytes, SANDBOX_LIMITS.workDiskBytes, 1024 ** 2)),
    tmpDiskBytes: Math.floor(lim(spec.tmpDiskBytes, SANDBOX_LIMITS.tmpDiskBytes, 1024 ** 2)),
    totalWallClockSeconds: Math.floor(lim(spec.totalWallClockSeconds, SANDBOX_LIMITS.totalWallClockSeconds, 5)),
  };
}

/** The ONLY environment variables a sandbox container may receive. Fixed names; values come from this repo. */
export const SANDBOX_ENV_ALLOWLIST = [
  'HOME',
  'CI',
  'NO_COLOR',
  'LANG',
  'npm_config_cache',
  'npm_config_registry',
  'npm_config_update_notifier',
  'PIP_CACHE_DIR',
  'PIP_INDEX_URL',
  'PIP_DISABLE_PIP_VERSION_CHECK',
  'PYTHONDONTWRITEBYTECODE',
  'PYTHONHASHSEED',
] as const;

/** Names that must never appear, even by accident, in any container env (defence in depth for the allowlist). */
const SECRET_NAME_RE = /(SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|API_?KEY|ACCESS_?KEY|AWS_|S3_|DATABASE|REDIS|GITHUB|GH_|NPM_TOKEN)/i;

export function assertEnvSafe(env: Record<string, string>): void {
  for (const k of Object.keys(env)) {
    if (!(SANDBOX_ENV_ALLOWLIST as readonly string[]).includes(k)) throw new PolicyError(`env var not allowlisted: ${k}`);
    if (SECRET_NAME_RE.test(k)) throw new PolicyError(`env var name looks secret-bearing: ${k}`);
  }
}

export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyError';
  }
}

/**
 * Last-line linter over the final `docker run` argv, run immediately before spawn AND by the escape suite.
 * It does not build anything: it proves what was built has every required hardening flag and none of the
 * forbidden ones. If a future edit to docker-args.ts drops a flag, this throws and nothing starts.
 */
export function assertHardenedArgs(args: readonly string[]): void {
  const has = (flag: string): boolean => args.includes(flag);
  const valueOf = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const all = (flag: string): string[] => args.flatMap((a, i) => (a === flag ? [args[i + 1] ?? ''] : []));

  const need = (ok: boolean, what: string): void => {
    if (!ok) throw new PolicyError(`missing required hardening: ${what}`);
  };
  need(args[0] === 'run', "argv[0] is 'run'");
  need(has('--read-only'), '--read-only');
  need(valueOf('--user') === '65532:65532', '--user 65532:65532');
  need(valueOf('--cap-drop') === 'ALL', '--cap-drop ALL');
  need(all('--security-opt').includes('no-new-privileges'), 'no-new-privileges');
  need(all('--security-opt').some((o) => o.startsWith('seccomp=') && !o.includes('unconfined')), 'seccomp profile');
  need(Number(valueOf('--pids-limit')) > 0, '--pids-limit');
  need(!!valueOf('--memory') && valueOf('--memory') === valueOf('--memory-swap'), '--memory with equal --memory-swap (no swap)');
  need(Number(valueOf('--cpus')) > 0, '--cpus');
  need(valueOf('--ipc') === 'none' || valueOf('--ipc') === 'private', '--ipc none/private');
  need(has('--rm'), '--rm (ephemeral)');
  need(has('-i') && !has('-t'), 'stdin attached, no tty');
  const net = valueOf('--network');
  need(net !== undefined && net !== 'host' && !net.startsWith('container:'), '--network none or the proxy network');
  const tmpfs = all('--tmpfs');
  need(tmpfs.some((t) => t.startsWith('/work:')) && tmpfs.every((t) => /size=\d+/.test(t)), 'size-capped tmpfs mounts');

  const forbidden = ['--privileged', '--cap-add', '--device', '-v', '--volume', '--mount', '--volumes-from', '--env-file', '--pid', '--userns', '--uts', '--cgroupns', '--add-host', '--link', '--sysctl', '--security-opt=seccomp=unconfined', '--ipc=host', '--network=host'];
  for (const f of forbidden) if (args.some((a) => a === f || a.startsWith(`${f}=`))) throw new PolicyError(`forbidden flag present: ${f}`);
  // No argument may reference host control paths. The seccomp/apparmor option values are the only host-side paths
  // the CLI legitimately receives, so they are exempt.
  const bad = args.filter((a) => /docker\.sock|\/var\/run|\/proc\/sys|\/sys\b/.test(a) && !a.startsWith('seccomp=') && !a.startsWith('apparmor='));
  if (bad.length) throw new PolicyError('argument references a host control path');
  // Env: only separate `-e KEY=VALUE` pairs, only allowlisted names.
  const envs = all('-e').map((kv) => kv.split('=')[0]);
  assertEnvSafe(Object.fromEntries(envs.map((k) => [k, ''])));
  if (args.some((a) => a.startsWith('-e') && a !== '-e')) throw new PolicyError('env must be passed as separate -e KEY=VALUE');
}
