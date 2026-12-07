import { EventEmitter } from 'node:events';
import type { spawn } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildScannerArgs, ContainerError, normalizeHostPath, getImageLabel, imageExists, runScannerContainer } from './container.js';

const base = { image: 'audit-scanner-gitleaks:local', name: 'audit-scan-06-abc', targetDir: '/tmp/job/tree', outDir: '/tmp/job/out' };

/** Minimal stand-in for a ChildProcess. */
class FakeChild extends EventEmitter {
  stderr = new EventEmitter();
  stdout = new EventEmitter();
  killed: string | null = null;
  kill(sig?: string) {
    this.killed = sig ?? 'SIGTERM';
    return true;
  }
}

function fakeSpawn() {
  const calls: { cmd: string; args: string[]; opts: unknown; child: FakeChild }[] = [];
  const impl = ((cmd: string, args: string[], opts: unknown) => {
    const child = new FakeChild();
    calls.push({ cmd, args, opts, child });
    return child;
  }) as unknown as typeof spawn;
  return { impl, calls };
}

afterEach(() => vi.useRealTimers());

describe('buildScannerArgs', () => {
  it('applies every hardening flag, in the same form as scripts/run-scanner.sh', () => {
    const a = buildScannerArgs(base);
    const pair = (flag: string, value: string) => {
      const i = a.indexOf(flag);
      expect(i).toBeGreaterThan(-1);
      expect(a[i + 1]).toBe(value);
    };
    expect(a[0]).toBe('run');
    expect(a).toContain('--rm');
    expect(a).toContain('--read-only');
    pair('--network', 'none');
    pair('--cap-drop', 'ALL');
    pair('--security-opt', 'no-new-privileges');
    pair('--pids-limit', '256');
    pair('--memory', '1g');
    pair('--cpus', '1');
    pair('--user', '65532:65532');
    pair('--tmpfs', '/tmp:rw,noexec,nosuid,size=256m');
    pair('--name', base.name);
    expect(a[a.length - 1]).toBe(base.image); // image last, no command after it
  });

  it('mounts the target read-only at /scan and the output dir at /out', () => {
    const a = buildScannerArgs(base);
    expect(a).toContain(`type=bind,source=${base.targetDir},target=/scan,readonly`);
    expect(a).toContain(`type=bind,source=${base.outDir},target=/out`);
  });

  it('keeps user-controlled values as separate array elements', () => {
    const a = buildScannerArgs({ ...base, memory: '512m', cpus: '0.5' });
    expect(a).toContain(base.name);
    expect(a).toContain(base.image);
    expect(a).toContain('512m');
    expect(a).toContain('0.5');
    // No element is a joined "flag value" string.
    expect(a.some((x) => x.startsWith('--') && x.includes(' '))).toBe(false);
  });

  it('sizes the /tmp tmpfs from tmpfsSize and keeps the other tmpfs flags', () => {
    const a = buildScannerArgs({ ...base, tmpfsSize: '512m' });
    expect(a[a.indexOf('--tmpfs') + 1]).toBe('/tmp:rw,noexec,nosuid,size=512m');
    expect(() => buildScannerArgs({ ...base, tmpfsSize: '512m,exec' })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, tmpfsSize: '--x' })).toThrow(ContainerError);
  });

  it('appends command elements after the image as separate argv elements and keeps every hardening flag', () => {
    const a = buildScannerArgs({ ...base, command: ['config', '--severity', 'HIGH,CRITICAL'] });
    expect(a.slice(a.indexOf(base.image))).toEqual([base.image, 'config', '--severity', 'HIGH,CRITICAL']);
    expect(a).toContain('--read-only');
    expect(a[a.indexOf('--network') + 1]).toBe('none');
    expect(a[a.indexOf('--cap-drop') + 1]).toBe('ALL');
    expect(a[a.indexOf('--user') + 1]).toBe('65532:65532');
    // No command: image stays last.
    expect(buildScannerArgs({ ...base, command: [] }).at(-1)).toBe(base.image);
  });

  it('rejects empty, control-character and oversized command arguments', () => {
    expect(() => buildScannerArgs({ ...base, command: [''] })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, command: ['config\n--privileged'] })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, command: ['a'.repeat(257)] })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, command: Array.from({ length: 17 }, () => 'x') })).toThrow(ContainerError);
  });

  it('always mounts extra mounts read-only', () => {
    const a = buildScannerArgs({ ...base, extraMounts: [{ host: '/rules/dir', container: '/rules' }] });
    expect(a).toContain('type=bind,source=/rules/dir,target=/rules,readonly');
  });

  it('mounts a named volume read-only and an anonymous scratch volume, keeping every hardening flag', () => {
    const a = buildScannerArgs({
      ...base,
      volumeMounts: [{ volume: 'audit-trivy-db', container: '/db-ro' }],
      scratchTarget: '/work',
    });
    expect(a).toContain('type=volume,source=audit-trivy-db,target=/db-ro,readonly');
    expect(a).toContain('type=volume,target=/work'); // anonymous: no source, writable, removed by --rm
    expect(a).toContain('--rm');
    expect(a).toContain('--read-only');
    expect(a).toContain('--cap-drop');
    expect(a[a.length - 1]).toBe(base.image);
  });

  it('rejects bad volume names and reserved or duplicate mount targets', () => {
    expect(() => buildScannerArgs({ ...base, volumeMounts: [{ volume: '/etc', container: '/db-ro' }] })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, volumeMounts: [{ volume: 'v,source=/etc', container: '/db-ro' }] })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, scratchTarget: '/scan' })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, scratchTarget: '/out' })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, scratchTarget: '/tmp' })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, scratchTarget: '/work x' })).toThrow(ContainerError);
    expect(() =>
      buildScannerArgs({ ...base, extraMounts: [{ host: '/h', container: '/work' }], scratchTarget: '/work' }),
    ).toThrow(ContainerError);
  });

  it('rejects option injection through names, images, limits and paths', () => {
    expect(() => buildScannerArgs({ ...base, name: '--privileged' })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, image: '-v /:/host img' })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, memory: '1g --privileged' })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, targetDir: '/x,source=/etc' })).toThrow(ContainerError);
    expect(() => buildScannerArgs({ ...base, extraMounts: [{ host: '/h', container: '/scan' }] })).toThrow(ContainerError);
  });
});

describe('normalizeHostPath', () => {
  it('converts Windows drive paths to forward slashes on win32', () => {
    expect(normalizeHostPath('C:\\saas\\.cache\\audit\\ws-1\\tree', 'win32')).toBe('C:/saas/.cache/audit/ws-1/tree');
    expect(normalizeHostPath('c:\\x', 'win32')).toBe('C:/x');
    expect(normalizeHostPath('D:/already/fine', 'win32')).toBe('D:/already/fine');
  });
  it('leaves POSIX paths and other platforms untouched', () => {
    expect(normalizeHostPath('/rules/dir', 'win32')).toBe('/rules/dir');
    expect(normalizeHostPath('/tmp/a', 'linux')).toBe('/tmp/a');
    expect(normalizeHostPath('C:\\x', 'linux')).toBe('C:\\x');
  });
  it('is applied to the bind mounts in the argv (and still rejects commas)', () => {
    if (process.platform === 'win32') {
      const a = buildScannerArgs({ image: 'img:1', name: 'n1', targetDir: 'C:\\a\\b', outDir: 'C:\\a\\o' });
      expect(a).toContain('type=bind,source=C:/a/b,target=/scan,readonly');
      expect(a).toContain('type=bind,source=C:/a/o,target=/out');
    }
    expect(() => buildScannerArgs({ image: 'img:1', name: 'n1', targetDir: 'C:\\a,b', outDir: '/o' })).toThrow(ContainerError);
  });
});

describe('runScannerContainer', () => {
  it('spawns with an argument array and shell:false, and resolves with the exit code and stderr tail', async () => {
    const s = fakeSpawn();
    const p = runScannerContainer({ ...base, timeoutMs: 10_000, signal: new AbortController().signal, spawnImpl: s.impl });
    const run = s.calls[0]!;
    expect(run.cmd).toBe('docker');
    expect(Array.isArray(run.args)).toBe(true);
    expect((run.opts as { shell: boolean }).shell).toBe(false);
    run.child.stderr.emit('data', Buffer.from('some log'));
    run.child.emit('close', 0);
    await expect(p).resolves.toMatchObject({ exitCode: 0, stderrTail: 'some log' });
  });

  it('on wall-clock timeout kills the NAMED container and rejects with kind timeout', async () => {
    vi.useFakeTimers();
    const s = fakeSpawn();
    const p = runScannerContainer({ ...base, timeoutMs: 1000, signal: new AbortController().signal, spawnImpl: s.impl });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(1000);
    const kill = s.calls.find((c) => c.args[0] === 'kill');
    expect(kill?.args).toEqual(['kill', base.name]);
    s.calls[0]!.child.emit('close', 137);
    await assertion;
  });

  it('on abort kills the container and rejects with kind aborted', async () => {
    const s = fakeSpawn();
    const ac = new AbortController();
    const p = runScannerContainer({ ...base, timeoutMs: 60_000, signal: ac.signal, spawnImpl: s.impl });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'aborted' });
    ac.abort();
    expect(s.calls.some((c) => c.args[0] === 'kill' && c.args[1] === base.name)).toBe(true);
    s.calls[0]!.child.emit('close', 137);
    await assertion;
  });

  it('force-kills a hung docker client after the grace period', async () => {
    vi.useFakeTimers();
    const s = fakeSpawn();
    const p = runScannerContainer({ ...base, timeoutMs: 100, signal: new AbortController().signal, spawnImpl: s.impl });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(100 + 10_000);
    expect(s.calls[0]!.child.killed).toBe('SIGKILL');
    await assertion;
  });

  it('rejects with kind unreachable when the docker binary cannot be spawned', async () => {
    const s = fakeSpawn();
    const p = runScannerContainer({ ...base, timeoutMs: 1000, signal: new AbortController().signal, spawnImpl: s.impl });
    s.calls[0]!.child.emit('error', Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }));
    await expect(p).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('does not spawn when the signal is already aborted', async () => {
    const s = fakeSpawn();
    const ac = new AbortController();
    ac.abort();
    await expect(runScannerContainer({ ...base, timeoutMs: 1000, signal: ac.signal, spawnImpl: s.impl })).rejects.toMatchObject({
      kind: 'aborted',
    });
    expect(s.calls).toHaveLength(0);
  });
});

describe('imageExists / getImageLabel', () => {
  it('imageExists is true on exit 0 and false on a plain non-zero exit', async () => {
    const s = fakeSpawn();
    const yes = imageExists(base.image, { spawnImpl: s.impl });
    s.calls[0]!.child.emit('close', 0);
    expect(await yes).toBe(true);
    const no = imageExists(base.image, { spawnImpl: s.impl });
    s.calls[1]!.child.stderr.emit('data', 'Error: No such image: x');
    s.calls[1]!.child.emit('close', 1);
    expect(await no).toBe(false);
  });

  it('imageExists rejects (not false) when the daemon is unreachable', async () => {
    const s = fakeSpawn();
    const p = imageExists(base.image, { spawnImpl: s.impl });
    s.calls[0]!.child.stderr.emit('data', 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock.');
    s.calls[0]!.child.emit('close', 1);
    await expect(p).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('getImageLabel returns the trimmed label, or null when unset', async () => {
    const s = fakeSpawn();
    const v = getImageLabel(base.image, 'org.audit.scanner.version', { spawnImpl: s.impl });
    s.calls[0]!.child.stdout.emit('data', '8.21.2\n');
    s.calls[0]!.child.emit('close', 0);
    expect(await v).toBe('8.21.2');
    expect(s.calls[0]!.args).toContain(base.image);

    const none = getImageLabel(base.image, 'org.audit.scanner.version', { spawnImpl: s.impl });
    s.calls[1]!.child.stdout.emit('data', '<no value>\n');
    s.calls[1]!.child.emit('close', 0);
    expect(await none).toBeNull();
  });

  it('getImageLabel rejects label names that could break the template', async () => {
    await expect(getImageLabel(base.image, 'a" }} {{ x')).rejects.toBeInstanceOf(ContainerError);
  });
});
