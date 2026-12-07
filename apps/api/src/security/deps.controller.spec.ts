import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PassThrough } from 'node:stream';
import { DepsController } from './deps.controller';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const AID = '55555555-5555-4555-8555-555555555555';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

const STORED_KEY = `tenants/${ORG}/audits/${AID}/sbom.cdx.json`;

function fakeRes() {
  const headers: Record<string, string> = {};
  const out = new PassThrough();
  const res = Object.assign(out, {
    status: jest.fn().mockReturnThis(),
    setHeader: jest.fn((k: string, v: string) => {
      headers[k] = v;
    }),
  });
  return { res, headers, out };
}

function setup(key: string | null, storageFails = false) {
  const deps = {
    sbomObjectKey: jest.fn(async () => key),
    list: jest.fn(async () => ({ packages: [], total: 0 })),
    dependencies: jest.fn(async () => ({ projects: [] })),
  };
  const body = new PassThrough();
  const storage = {
    getObjectStream: jest.fn(async () => {
      if (storageFails) throw new Error('NoSuchKey with internal detail');
      return body;
    }),
  };
  return { ctl: new DepsController(deps as never, storage as never), deps, storage, body };
}

describe('DepsController.sbom', () => {
  it('streams the stored object with download-safe headers', async () => {
    const m = setup(STORED_KEY);
    const r = fakeRes();
    await m.ctl.sbom(user, AID, r.res as never);
    m.body.end('{"bomFormat":"CycloneDX"}');
    const chunks: Buffer[] = [];
    for await (const c of r.out) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('{"bomFormat":"CycloneDX"}');
    expect(r.headers).toMatchObject({
      'Content-Type': 'application/vnd.cyclonedx+json',
      'Content-Disposition': `attachment; filename=sbom-${AID}.cdx.json`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it('takes the object key from the database row, never from the request', async () => {
    const m = setup(STORED_KEY);
    await m.ctl.sbom(user, AID, fakeRes().res as never);
    expect(m.deps.sbomObjectKey).toHaveBeenCalledWith(user, AID);
    expect(m.storage.getObjectStream).toHaveBeenCalledWith('reports', STORED_KEY);
  });

  it('404 for a foreign or missing audit and never touches storage', async () => {
    const m = setup(null);
    await expect(m.ctl.sbom(user, AID, fakeRes().res as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(m.storage.getObjectStream).not.toHaveBeenCalled();
  });

  it('404 without storage detail when the object is gone', async () => {
    const m = setup(STORED_KEY, true);
    const err = await m.ctl.sbom(user, AID, fakeRes().res as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(JSON.stringify((err as NotFoundException).getResponse())).not.toContain('NoSuchKey');
  });
});

describe('DepsController query validation', () => {
  it('rejects a non-UUID projectId', () => {
    expect(() => setup(null).ctl.dependencies(user, 'not-a-uuid')).toThrow(BadRequestException);
  });

  it('applies default and maximum limits', async () => {
    const m = setup(null);
    await m.ctl.list(user, AID);
    expect(m.deps.list).toHaveBeenLastCalledWith(user, AID, { limit: 50, offset: 0, q: undefined });
    expect(() => m.ctl.list(user, AID, '201')).toThrow(BadRequestException);
    expect(() => m.ctl.list(user, AID, '0')).toThrow(BadRequestException);
    expect(() => m.ctl.list(user, AID, '10', '-1')).toThrow(BadRequestException);
    expect(() => m.ctl.list(user, AID, 'abc')).toThrow(BadRequestException);
  });

  it('passes q through unmodified (escaping happens in the service, bound as a parameter)', async () => {
    const m = setup(null);
    await m.ctl.list(user, AID, '5', '10', "x'; DROP TABLE y;--");
    expect(m.deps.list).toHaveBeenLastCalledWith(user, AID, { limit: 5, offset: 10, q: "x'; DROP TABLE y;--" });
  });

  it('rejects an over-long q', () => {
    expect(() => setup(null).ctl.list(user, AID, '5', '0', 'a'.repeat(101))).toThrow(BadRequestException);
  });
});
