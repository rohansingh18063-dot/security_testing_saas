import { SANDBOX_LIMITS } from '@audit/shared';
import { assertEnvSafe, assertHardenedArgs, clampSpec } from './policy.js';
import type { ContainerSpec } from './policy.js';

/**
 * Builds the `docker run` argv for ONE sandbox run. Pure function: no I/O, so the escape-suite harness, the unit
 * tests and the runtime all use the same code path (a drifted copy would defeat the pen-test).
 *
 * Hardening, mapped to docs/05 section 4.3:
 *  - no host mounts at all: the snapshot arrives on STDIN as a tarball and is unpacked inside the container into a
 *    size-capped tmpfs (one-way copy). Results leave on STDOUT. No bind mounts, no volumes, no docker socket.
 *  - read-only root, non-root uid (65532), all capabilities dropped, no-new-privileges, seccomp allowlist profile,
 *    optional AppArmor profile, private PID/IPC/UTS namespaces (docker default, never 'host')
 *  - network none (default) or a docker --internal network whose only peer is an egress-allowlist registry proxy
 *  - pids, memory (swap disabled), cpus, ulimits (core 0, fsize, nofile), tmpfs size caps
 *  - ephemeral: --rm, unique name, labelled for orphan cleanup
 *  - env: fixed allowlist, never a secret, never a value from the runner's own environment
 *
 * Flag spelling is standard Docker CLI; every flag below is marked as checked against docs only, so
 * TODO(pin on first install): run `docker run --help` on the pinned engine and the pen-tester's host.
 */
export function buildDockerRunArgs(input: ContainerSpec): string[] {
  const spec = clampSpec(input);
  const mem = String(spec.memoryBytes);

  const env: Record<string, string> = {
    HOME: '/home/sandbox',
    CI: 'true',
    NO_COLOR: '1',
    LANG: 'C.UTF-8',
    npm_config_cache: '/home/sandbox/.npm',
    npm_config_update_notifier: 'false',
    PIP_CACHE_DIR: '/home/sandbox/.cache/pip',
    PIP_DISABLE_PIP_VERSION_CHECK: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONHASHSEED: '0',
  };
  let network: string;
  if (spec.network.mode === 'registry_proxy') {
    network = spec.network.networkName;
    // Package managers are pointed at the proxy only; the proxy allowlists the registries (infra/sandbox/registry-proxy).
    // proxyUrl is the proxy BASE (e.g. http://registry-proxy:8080/); paths match infra/sandbox/registry-proxy/nginx.conf.
    const base = spec.network.proxyUrl.endsWith('/') ? spec.network.proxyUrl : `${spec.network.proxyUrl}/`;
    env.npm_config_registry = `${base}npm/`;
    env.PIP_INDEX_URL = `${base}pypi/`;
  } else {
    network = 'none';
  }
  assertEnvSafe(env);

  const args: string[] = [
    'run',
    '--rm',
    '-i', // stdin carries the snapshot; NO -t (a tty would merge streams)
    '--name', `audit-sbx-${spec.runId}`,
    '--label', 'audit.sandbox=1',
    '--label', `audit.sandbox.run=${spec.runId}`,
    '--init', // reaps zombies so a fork-and-orphan loop cannot hide from pids accounting
    '--network', network,
    '--read-only',
    '--user', '65532:65532',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--security-opt', `seccomp=${spec.seccompProfilePath}`,
    ...(spec.apparmorProfile ? ['--security-opt', `apparmor=${spec.apparmorProfile}`] : []),
    '--ipc', 'none',
    '--pids-limit', String(spec.pids),
    '--memory', mem,
    '--memory-swap', mem, // equal to --memory => no swap
    '--cpus', String(spec.cpus),
    '--ulimit', 'core=0',
    '--ulimit', `nofile=${1024}:${1024}`,
    '--ulimit', `fsize=${spec.workDiskBytes}:${spec.workDiskBytes}`,
    // tmpfs only. /work is writable AND executable (node_modules/.bin, native build output need exec);
    // /tmp is noexec. All have hard size AND inode caps (nr_inodes; found by escape probe 04: without it a tmpfs accepts
    // 200k+ empty files); nodev,nosuid everywhere.
    '--tmpfs', `/work:rw,nosuid,nodev,exec,size=${spec.workDiskBytes},mode=1777,nr_inodes=400000`,
    '--tmpfs', `/tmp:rw,nosuid,nodev,noexec,size=${spec.tmpDiskBytes},mode=1777,nr_inodes=65536`,
    '--tmpfs', `/home/sandbox:rw,nosuid,nodev,exec,size=${256 * 1024 ** 2},mode=0700,uid=65532,gid=65532,nr_inodes=65536`,
    '--workdir', '/work',
    // The container's own stdout carries only the supervisor's result JSON; docker's log copy is disabled so output
    // is not stored twice. TODO(pin on first install): confirm --log-driver none still allows attached stdout on the pinned engine.
    '--log-driver', 'none',
    '--stop-timeout', '1',
    ...(spec.runtime === 'gvisor' ? ['--runtime', 'runsc'] : []),
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    spec.image,
    // Entrypoint of the image is the supervisor (infra/sandbox/image). No user-supplied argv reaches Docker.
  ];

  assertHardenedArgs(args); // refuse to return anything that fails the linter
  return args;
}

/** Spec the worker uses by default: ceilings straight from SANDBOX_LIMITS. */
export function defaultSpec(base: Pick<ContainerSpec, 'runId' | 'image' | 'network' | 'seccompProfilePath' | 'apparmorProfile' | 'runtime'>): ContainerSpec {
  return {
    ...base,
    memoryBytes: SANDBOX_LIMITS.memoryBytes,
    cpus: SANDBOX_LIMITS.cpus,
    pids: SANDBOX_LIMITS.pids,
    workDiskBytes: SANDBOX_LIMITS.workDiskBytes,
    tmpDiskBytes: SANDBOX_LIMITS.tmpDiskBytes,
    totalWallClockSeconds: SANDBOX_LIMITS.totalWallClockSeconds,
  };
}
