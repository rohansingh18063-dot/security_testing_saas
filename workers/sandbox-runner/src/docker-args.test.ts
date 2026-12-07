// Written, NOT run (build-only phase). Hardening flags are asserted on the real argv builder.
import { describe, expect, it } from 'vitest';
import { SANDBOX_LIMITS } from '@audit/shared';
import { buildDockerRunArgs, defaultSpec } from './docker-args.js';
import { PolicyError, assertHardenedArgs } from './policy.js';

const base = defaultSpec({
  runId: '11111111-1111-4111-8111-111111111111',
  image: 'audit-sandbox-run:local',
  network: { mode: 'none' },
  seccompProfilePath: './infra/sandbox/seccomp-sandbox.json',
  apparmorProfile: null,
  runtime: 'gvisor',
});
const val = (a: string[], f: string) => a[a.indexOf(f) + 1];

describe('buildDockerRunArgs', () => {
  const args = buildDockerRunArgs(base);

  it('has the full hardening set', () => {
    expect(args[0]).toBe('run');
    expect(args).toContain('--read-only');
    expect(args).toContain('--rm');
    expect(val(args, '--user')).toBe('65532:65532');
    expect(val(args, '--cap-drop')).toBe('ALL');
    expect(val(args, '--network')).toBe('none');
    expect(val(args, '--ipc')).toBe('none');
    expect(args).toContain('no-new-privileges');
    expect(args.some((a) => a.startsWith('seccomp=') && !a.includes('unconfined'))).toBe(true);
    expect(val(args, '--runtime')).toBe('runsc');
  });

  it('disables swap and caps pids, memory, cpus', () => {
    expect(val(args, '--memory')).toBe(val(args, '--memory-swap'));
    expect(Number(val(args, '--pids-limit'))).toBeLessThanOrEqual(SANDBOX_LIMITS.pids);
    expect(Number(val(args, '--memory'))).toBeLessThanOrEqual(SANDBOX_LIMITS.memoryBytes);
    expect(Number(val(args, '--cpus'))).toBeLessThanOrEqual(SANDBOX_LIMITS.cpus);
  });

  it('uses only size-capped tmpfs mounts and NO host mounts, volumes or socket', () => {
    for (const f of ['-v', '--volume', '--mount', '--volumes-from', '--device', '--privileged', '--cap-add', '--pid', '--env-file']) {
      expect(args).not.toContain(f);
    }
    expect(args.join(' ')).not.toMatch(/docker\.sock/);
    const tmpfs = args.flatMap((a, i) => (a === '--tmpfs' ? [args[i + 1]] : []));
    expect(tmpfs.length).toBeGreaterThanOrEqual(3);
    for (const t of tmpfs) expect(t).toMatch(/size=\d+/);
    expect(tmpfs.find((t) => t!.startsWith('/tmp:'))).toMatch(/noexec/);
    // inode caps (escape probe 04 found uncapped tmpfs inodes)
    for (const t of tmpfs) expect(t).toMatch(/nr_inodes=[0-9]+/);
  });

  it('passes only allowlisted env names and never a secret', () => {
    const names = args.flatMap((a, i) => (a === '-e' ? [args[i + 1]!.split('=')[0]!] : []));
    expect(names).not.toContain('S3_SECRET_KEY');
    expect(names.every((n) => !/SECRET|TOKEN|PASSWORD|KEY/i.test(n))).toBe(true);
  });

  it('puts the image last and passes no user-controlled argv after it', () => {
    expect(args[args.length - 1]).toBe('audit-sandbox-run:local');
  });

  it('plain docker adds no runtime flag; apparmor only when configured', () => {
    expect(buildDockerRunArgs({ ...base, runtime: 'docker' })).not.toContain('--runtime');
    expect(buildDockerRunArgs({ ...base, apparmorProfile: 'audit-sandbox' }).join(' ')).toContain('apparmor=audit-sandbox');
  });

  it('clamps oversize requests down to the ceilings, never up', () => {
    const a = buildDockerRunArgs({ ...base, memoryBytes: 1e12, pids: 1e6, cpus: 64 });
    expect(Number(val(a, '--memory'))).toBe(SANDBOX_LIMITS.memoryBytes);
    expect(Number(val(a, '--pids-limit'))).toBe(SANDBOX_LIMITS.pids);
    expect(Number(val(a, '--cpus'))).toBe(SANDBOX_LIMITS.cpus);
    const lower = buildDockerRunArgs({ ...base, pids: 32 });
    expect(Number(val(lower, '--pids-limit'))).toBe(32);
  });

  it('registry-proxy mode uses the named internal network and points package managers at the proxy only', () => {
    const a = buildDockerRunArgs({ ...base, network: { mode: 'registry_proxy', networkName: 'audit-sandbox-egress', proxyUrl: 'http://registry-proxy:8080/' } });
    expect(val(a, '--network')).toBe('audit-sandbox-egress');
    expect(a).toContain('npm_config_registry=http://registry-proxy:8080/npm/');
    expect(a).toContain('PIP_INDEX_URL=http://registry-proxy:8080/pypi/');
  });
});

describe('assertHardenedArgs rejects a weakened argv', () => {
  const good = buildDockerRunArgs(base);
  const without = (flag: string, withValue = true) => {
    const i = good.indexOf(flag);
    return good.filter((_, j) => j !== i && !(withValue && j === i + 1));
  };
  it.each([
    ['--read-only', false],
    ['--cap-drop', true],
    ['--user', true],
    ['--pids-limit', true],
    ['--memory-swap', true],
  ])('missing %s is refused', (flag, v) => {
    expect(() => assertHardenedArgs(without(flag, v))).toThrow(PolicyError);
  });
  it.each([['--privileged'], ['--cap-add=SYS_ADMIN'], ['-v=/:/host'], ['--network=host'], ['--pid=host'], ['--device=/dev/mem'], ['--mount=type=bind,src=/,dst=/h']])('extra %s is refused', (extra) => {
    expect(() => assertHardenedArgs([...good.slice(0, 1), extra, ...good.slice(1)])).toThrow(PolicyError);
  });
  it('a secret-looking env name is refused', () => {
    expect(() => assertHardenedArgs([...good.slice(0, 1), '-e', 'AWS_SECRET_ACCESS_KEY=x', ...good.slice(1)])).toThrow(PolicyError);
  });
  it('seccomp=unconfined is refused', () => {
    expect(() => assertHardenedArgs(good.map((a) => (a.startsWith('seccomp=') ? 'seccomp=unconfined' : a)))).toThrow(PolicyError);
  });
});
