import { createHash } from 'node:crypto';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SBOM_MAX_BYTES, SbomError, sbomObjectKey, uploadSbom, validateSbomFile } from './sbom.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sbom-test-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof SbomError ? e.code : 'other';
  }
  return null;
};

describe('validateSbomFile', () => {
  it('accepts a CycloneDX document and returns its size and sha256', async () => {
    const body = JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.5', components: [] });
    const p = join(dir, 'sbom.cdx.json');
    await writeFile(p, body);
    const v = await validateSbomFile(p);
    expect(v.sizeBytes).toBe(Buffer.byteLength(body));
    expect(v.sha256).toBe(createHash('sha256').update(body).digest('hex'));
    expect(v.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects JSON that is not CycloneDX', async () => {
    const p = join(dir, 'a.json');
    await writeFile(p, JSON.stringify({ spdxVersion: 'SPDX-2.3' }));
    expect(await codeOf(validateSbomFile(p))).toBe('invalid');
    await writeFile(p, JSON.stringify([{ bomFormat: 'CycloneDX' }]));
    expect(await codeOf(validateSbomFile(p))).toBe('invalid');
    await writeFile(p, 'null');
    expect(await codeOf(validateSbomFile(p))).toBe('invalid');
  });

  it('rejects invalid JSON without echoing its content', async () => {
    const p = join(dir, 'b.json');
    await writeFile(p, '{not json SENTINEL-CONTENT');
    try {
      await validateSbomFile(p);
      expect.unreachable();
    } catch (e) {
      expect((e as SbomError).code).toBe('invalid');
      expect((e as Error).message).not.toContain('SENTINEL-CONTENT');
    }
  });

  it('rejects a missing file', async () => {
    expect(await codeOf(validateSbomFile(join(dir, 'nope.json')))).toBe('missing');
  });

  it('rejects a file over the size cap (sparse file, checked before reading)', async () => {
    const p = join(dir, 'big.json');
    const fh = await open(p, 'w');
    await fh.truncate(SBOM_MAX_BYTES + 1);
    await fh.close();
    expect(await codeOf(validateSbomFile(p))).toBe('too_large');
  });
});

describe('sbomObjectKey / uploadSbom', () => {
  it('builds the key the API expects', () => {
    expect(sbomObjectKey('org-1', 'audit-1')).toBe('tenants/org-1/audits/audit-1/sbom.cdx.json');
  });

  it('sends one PutObject with bucket, key, length and the CycloneDX content type', async () => {
    const p = join(dir, 'sbom.cdx.json');
    await writeFile(p, '{"bomFormat":"CycloneDX"}');
    const sent: unknown[] = [];
    const s3 = { send: async (c: unknown) => void sent.push(c) } as never;
    await uploadSbom({ s3, bucket: 'reports', key: 'k/sbom.cdx.json', filePath: p, sizeBytes: 25 });
    expect(sent).toHaveLength(1);
    const cmd = sent[0] as PutObjectCommand;
    expect(cmd).toBeInstanceOf(PutObjectCommand);
    expect(cmd.input).toMatchObject({
      Bucket: 'reports',
      Key: 'k/sbom.cdx.json',
      ContentLength: 25,
      ContentType: 'application/vnd.cyclonedx+json',
    });
    // Close the stream the command opened so the temp dir can be removed on Windows.
    (cmd.input.Body as { destroy: () => void }).destroy();
  });
});
