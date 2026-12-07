import { describe, expect, it } from 'vitest';
import { ContainerError } from '../../sandbox/container.js';
import { buildLiveContainerArgs, type LiveContainerOpts } from './live-container.js';

// Written (not run).
const base: LiveContainerOpts = {
  image: 'audit-live-k6:local',
  name: 'audit-live-k6-1234abcd',
  network: 'audit-live-egress',
  host: 'shop.example.com',
  pinnedIp: '93.184.216.34',
  outDir: '/tmp/live-k6-abc',
  env: { TARGET_ORIGIN: 'https://shop.example.com' },
};

const refuses = (o: Partial<LiveContainerOpts>) => {
  try {
    buildLiveContainerArgs({ ...base, ...o });
  } catch (e) {
    expect(e).toBeInstanceOf(ContainerError);
    return;
  }
  throw new Error('expected refusal');
};

describe('buildLiveContainerArgs', () => {
  const args = buildLiveContainerArgs(base);
  const flag = (f: string) => args[args.indexOf(f) + 1];

  it('joins only the egress network and pins the target name to the approved ip', () => {
    expect(flag('--network')).toBe('audit-live-egress');
    expect(flag('--add-host')).toBe('shop.example.com:93.184.216.34');
  });

  it('is hardened: read-only, no caps, no new privileges, non-root, limits, noexec tmpfs', () => {
    expect(args).toContain('--read-only');
    expect(flag('--cap-drop')).toBe('ALL');
    expect(flag('--security-opt')).toBe('no-new-privileges');
    expect(flag('--user')).toBe('65532:65532');
    expect(args).toContain('--pids-limit');
    expect(args).toContain('--memory');
    expect(args.find((a) => a.startsWith('/tmp:'))).toContain('noexec');
  });

  it('mounts only the output dir (never a workspace) and puts the image last', () => {
    const mounts = args.filter((a, i) => args[i - 1] === '--mount');
    expect(mounts).toHaveLength(1);
    expect(mounts[0]).toContain('target=/out');
    expect(args[args.length - 1]).toBe(base.image);
  });

  it('refuses the host and none networks, root, bad hosts/ips/names and IP-literal hosts', () => {
    refuses({ network: 'host' });
    refuses({ network: 'none' });
    refuses({ user: '0:0' });
    refuses({ host: 'localhost' });
    refuses({ host: '10.0.0.1' });
    refuses({ host: 'a.example.com --privileged' });
    refuses({ pinnedIp: '1.2.3.4 --cap-add=ALL' });
    refuses({ name: 'x y' });
    refuses({ image: '--privileged' });
  });

  it('refuses env that could weaken the container or inject options', () => {
    refuses({ env: { 'bad key': 'x' } });
    refuses({ env: { LD_PRELOAD: '/x.so' } });
    refuses({ env: { NODE_OPTIONS: '--require x' } });
    refuses({ env: { OK: 'line1\nline2' } });
    refuses({ outDir: '/tmp/a,target=/etc' });
  });

  it('each env value is its own argv element', () => {
    const a = buildLiveContainerArgs({ ...base, env: { K6_PATHS: '/a; rm -rf /' } });
    expect(a).toContain('K6_PATHS=/a; rm -rf /'); // data, never parsed by a shell (shell:false)
  });
});
