import { describe, expect, it } from 'vitest';
import { buildClamArgs } from './av-runner.js';
import { buildSandboxArgs } from './sandbox-runner.js';

// Hostile-looking values: if any code concatenated args into one string, these would leak into flags.
const EVIL = '/tmp/x; rm -rf / && $(id) `id`';

function pairs(args: string[], flag: string): string[] {
  return args.flatMap((a, i) => (a === flag ? [args[i + 1] ?? ''] : []));
}

function expectHardening(args: string[]) {
  expect(args[0]).toBe('run');
  expect(args).toContain('--rm');
  expect(pairs(args, '--network')).toEqual(['none']);
  expect(args).toContain('--read-only');
  expect(pairs(args, '--cap-drop')).toEqual(['ALL']);
  expect(pairs(args, '--security-opt')).toEqual(['no-new-privileges']);
  expect(pairs(args, '--user')).toEqual(['65532:65532']);
  expect(pairs(args, '--pids-limit')).toHaveLength(1);
  expect(pairs(args, '--memory')).toHaveLength(1);
  expect(pairs(args, '--cpus')).toHaveLength(1);
  expect(pairs(args, '--tmpfs')[0]).toMatch(/^\/tmp:rw,noexec,nosuid,size=/);
  // Never privileged, never host networking, never a docker socket mount.
  expect(args).not.toContain('--privileged');
  expect(args.join(' ')).not.toContain('docker.sock');
}

describe('buildSandboxArgs', () => {
  const args = buildSandboxArgs({
    image: 'audit-ingest-sandbox:local',
    containerName: 'ingest-validate-1',
    zipPath: `${EVIL}/upload.zip`,
    outDir: `${EVIL}/out`,
  });

  it('includes every hardening flag', () => expectHardening(args));

  it('mounts the zip read-only and keeps host paths inside single elements', () => {
    const mounts = pairs(args, '--mount');
    expect(mounts).toHaveLength(2);
    expect(mounts[0]).toBe(`type=bind,source=${EVIL}/upload.zip,target=/in/upload.zip,readonly`);
    expect(mounts[1]).toBe(`type=bind,source=${EVIL}/out,target=/out`);
    // The hostile text appears only in whole --mount values, never in a flag or in the image/command.
    const withEvil = args.filter((a) => a.includes('rm -rf'));
    expect(withEvil).toEqual(mounts);
  });

  it('ends with the image as its own element (the ENTRYPOINT supplies the command)', () => {
    expect(args[args.length - 1]).toBe('audit-ingest-sandbox:local');
  });

  it('names the container so it can be killed on timeout', () => {
    expect(pairs(args, '--name')).toEqual(['ingest-validate-1']);
  });
});

describe('buildClamArgs', () => {
  const args = buildClamArgs({
    image: 'audit-clamav:local',
    containerName: 'ingest-av-1',
    treeDir: `${EVIL}/tree`,
    avJsonPath: `${EVIL}/av.json`,
    clamDbDir: `${EVIL}/db`,
  });

  it('includes every hardening flag', () => expectHardening(args));

  it('mounts tree and signature DB read-only, each as one element', () => {
    const mounts = pairs(args, '--mount');
    expect(mounts).toEqual([
      `type=bind,source=${EVIL}/tree,target=/scan,readonly`,
      `type=bind,source=${EVIL}/db,target=/db,readonly`,
      `type=bind,source=${EVIL}/av.json,target=/out/av.json`,
    ]);
    expect(args.filter((a) => a.includes('rm -rf'))).toEqual(mounts);
  });
});
