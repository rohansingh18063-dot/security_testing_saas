import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyByName, findInfraFiles, looksLikeKubernetes } from './infra-files.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'infra-files-test-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const put = async (rel: string, content = 'x') => {
  const abs = join(root, rel);
  await mkdir(join(abs, '..'), { recursive: true });
  await writeFile(abs, content);
};

describe('classifyByName', () => {
  it('recognises Dockerfile, Compose, Terraform and CI names', () => {
    expect(classifyByName('Dockerfile', '')).toBe('dockerfile');
    expect(classifyByName('Dockerfile.prod', 'app')).toBe('dockerfile');
    expect(classifyByName('api.dockerfile', '')).toBe('dockerfile');
    expect(classifyByName('docker-compose.yml', '')).toBe('compose');
    expect(classifyByName('docker-compose.override.yaml', '')).toBe('compose');
    expect(classifyByName('compose.yaml', '')).toBe('compose');
    expect(classifyByName('main.tf', 'infra')).toBe('terraform');
    expect(classifyByName('ci.yml', '.github/workflows')).toBe('ci');
    expect(classifyByName('ci.yml', 'other')).toBe('yaml');
    expect(classifyByName('readme.md', '')).toBeNull();
  });
});

describe('looksLikeKubernetes', () => {
  it('needs top-level apiVersion and kind', () => {
    expect(looksLikeKubernetes('apiVersion: v1\nkind: Pod\n')).toBe(true);
    expect(looksLikeKubernetes('kind: Pod\n')).toBe(false);
    expect(looksLikeKubernetes('  apiVersion: v1\n  kind: Pod\n')).toBe(false);
  });
});

describe('findInfraFiles', () => {
  it('returns nothing for an empty workspace', async () => {
    expect(await findInfraFiles(root)).toEqual({ counts: {}, total: 0, kinds: [], truncated: false });
  });

  it('counts each kind and sniffs Kubernetes manifests', async () => {
    await put('Dockerfile');
    await put('docker-compose.yml');
    await put('infra/main.tf');
    await put('k8s/deploy.yaml', 'apiVersion: apps/v1\nkind: Deployment\n');
    await put('config/plain.yaml', 'name: nothing\n');
    await put('.github/workflows/ci.yml', 'on: push\n');
    const r = await findInfraFiles(root);
    expect(r.counts).toEqual({ dockerfile: 1, compose: 1, terraform: 1, kubernetes: 1, ci: 1 });
    expect(r.total).toBe(5);
    expect(r.truncated).toBe(false);
  });

  it('skips node_modules and does not follow symlinks', async () => {
    await put('node_modules/pkg/Dockerfile');
    await mkdir(join(root, 'real'), { recursive: true });
    await put('real/main.tf');
    try {
      await symlink(join(root, 'real'), join(root, 'linkdir'), 'dir');
      await symlink(join(root, 'real', 'main.tf'), join(root, 'link.tf'));
    } catch {
      // Symlink creation can need privileges on Windows; the assertions below still hold without them.
    }
    const r = await findInfraFiles(root);
    expect(r.counts).toEqual({ terraform: 1 });
  });

  it('ignores oversized YAML files for Kubernetes sniffing', async () => {
    await put('big.yaml', `apiVersion: v1\nkind: Pod\n${'#'.repeat(2000)}`);
    const r = await findInfraFiles(root, { maxEntries: 100, maxDepth: 5, maxSniffFileBytes: 100, sniffBytes: 100, maxSniffFiles: 10 });
    expect(r.total).toBe(0);
  });

  it('marks the result truncated at the entry limit, so zero hits is not read as absence', async () => {
    for (let i = 0; i < 5; i++) await put(`f${i}.txt`);
    const r = await findInfraFiles(root, { maxEntries: 3, maxDepth: 5, maxSniffFileBytes: 1000, sniffBytes: 100, maxSniffFiles: 10 });
    expect(r.truncated).toBe(true);
  });
});
