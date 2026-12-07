import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildClamdClientArgs, checkDbFreshness, runAntivirus } from './av-runner.js';

const EVIL = '/tmp/x; rm -rf / && $(id) `id`';

function pairs(args: string[], flag: string): string[] {
  return args.flatMap((a, i) => (a === flag ? [args[i + 1] ?? ''] : []));
}

describe('buildClamdClientArgs', () => {
  const args = buildClamdClientArgs({
    image: 'audit-clamav:clamd',
    containerName: 'ingest-av-1',
    treeDir: `${EVIL}/tree`,
    avJsonPath: `${EVIL}/av.json`,
    clamdSockVolume: 'audit-clamd-sock',
  });

  it('keeps the client network-less and hardened', () => {
    expect(pairs(args, '--network')).toEqual(['none']);
    expect(args).toContain('--read-only');
    expect(pairs(args, '--cap-drop')).toEqual(['ALL']);
    expect(pairs(args, '--security-opt')).toEqual(['no-new-privileges']);
    expect(pairs(args, '--user')).toEqual(['65532:65532']);
    expect(args).not.toContain('--privileged');
    expect(args.join(' ')).not.toContain('docker.sock');
  });

  it('mounts the tree read-only, the socket volume, and no signature DB', () => {
    expect(pairs(args, '--mount')).toEqual([
      `type=bind,source=${EVIL}/tree,target=/scan,readonly`,
      'type=volume,source=audit-clamd-sock,target=/run/clamd',
      `type=bind,source=${EVIL}/av.json,target=/out/av.json`,
    ]);
    expect(args.join(' ')).not.toContain('/db');
  });

  it('runs the clamd client entrypoint', () => {
    expect(pairs(args, '--entrypoint')).toEqual(['/usr/local/bin/scan-clamd.sh']);
    expect(args[args.length - 1]).toBe('audit-clamav:clamd');
  });
});

describe('checkDbFreshness', () => {
  async function dbDir(ageDays: number | null): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'clamdb-'));
    if (ageDays !== null) {
      const f = join(dir, 'freshclam.dat');
      await writeFile(f, 'x');
      const t = new Date(Date.now() - ageDays * 86_400_000);
      await utimes(f, t, t);
    }
    return dir;
  }

  it('accepts a fresh DB', async () => {
    const d = await dbDir(1);
    expect(await checkDbFreshness(d, 7)).toBeNull();
    await rm(d, { recursive: true });
  });

  it('rejects a stale DB', async () => {
    const d = await dbDir(30);
    expect(await checkDbFreshness(d, 7)).toMatch(/stale/);
    await rm(d, { recursive: true });
  });

  it('rejects a missing DB (unknown freshness is not fresh)', async () => {
    const d = await dbDir(null);
    expect(await checkDbFreshness(d, 7)).toMatch(/missing/);
    await rm(d, { recursive: true });
  });

  it('runAntivirus returns error, never clean, for a stale DB (docker is not invoked)', async () => {
    const d = await dbDir(30);
    const r = await runAntivirus({
      dockerBin: 'docker-must-not-run',
      image: 'x',
      treeDir: d,
      avJsonPath: join(d, 'av.json'),
      clamDbDir: d,
      clamdSockVolume: 'v',
    });
    expect(r.result).toBe('error');
    await rm(d, { recursive: true });
  });
});
