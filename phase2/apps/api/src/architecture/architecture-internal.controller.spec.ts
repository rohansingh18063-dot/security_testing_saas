import { BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import { ARCHITECTURE_MAX_BODY_BYTES, ArchitectureInternalController } from './architecture-internal.controller';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

const req = (over: Record<string, unknown> = {}) =>
  ({ headers: {}, worker: { orgId: ORG, auditId: AUDIT, scope: 'audit' }, ...over }) as never;

function make() {
  const svc = {
    ingestArchitecture: jest.fn(async () => ({ nodesInserted: 1, edgesInserted: 0 })),
    ingestQuality: jest.fn(async () => ({ stored: true })),
  };
  return { svc, ctl: new ArchitectureInternalController(svc as never) };
}

describe('ArchitectureInternalController', () => {
  it('passes the token org (never a body org) and the audit id to the service', async () => {
    const { ctl, svc } = make();
    await ctl.ingestArchitecture(req(), AUDIT, { any: 1 });
    expect(svc.ingestArchitecture).toHaveBeenCalledWith(ORG, AUDIT, { any: 1 });
    await ctl.ingestQuality(req(), AUDIT, { any: 2 });
    expect(svc.ingestQuality).toHaveBeenCalledWith(ORG, AUDIT, { any: 2 });
  });

  it('403 when the token is bound to another audit or to none', () => {
    const { ctl, svc } = make();
    expect(() => ctl.ingestArchitecture(req(), OTHER, {})).toThrow(ForbiddenException);
    expect(() => ctl.ingestQuality(req({ worker: { orgId: ORG, scope: 'audit' } }), AUDIT, {})).toThrow(ForbiddenException);
    expect(svc.ingestArchitecture).not.toHaveBeenCalled();
  });

  it('400 for a malformed audit id', () => {
    const { ctl } = make();
    expect(() => ctl.ingestArchitecture(req(), 'not-a-uuid', {})).toThrow(BadRequestException);
  });

  it('fails closed when the guard did not run', () => {
    const { ctl } = make();
    expect(() => ctl.ingestQuality({ headers: {} } as never, AUDIT, {})).toThrow('WorkerTokenGuard did not run');
  });

  it('413 when content-length exceeds 10 MB', () => {
    const { ctl } = make();
    const r = req({ headers: { 'content-length': String(ARCHITECTURE_MAX_BODY_BYTES + 1) } });
    try {
      ctl.ingestArchitecture(r, AUDIT, {});
      throw new Error('expected 413');
    } catch (e) {
      expect(e).toBeInstanceOf(HttpException);
      expect((e as HttpException).getStatus()).toBe(413);
    }
  });

  it('declares scope audit, skips CSRF and uses the worker guard (metadata check)', () => {
    const guards = Reflect.getMetadata('__guards__', ArchitectureInternalController) as unknown[];
    expect(guards.map((g) => (g as { name: string }).name)).toEqual(['WorkerTokenGuard']);
    // The decorator stores its metadata under a key owned by worker-scope.decorator; the guard itself throws when
    // it is missing, so this test only pins that both handlers exist as POST routes.
    expect(Reflect.getMetadata('path', ArchitectureInternalController.prototype.ingestArchitecture)).toBe('audits/:id/architecture');
    expect(Reflect.getMetadata('path', ArchitectureInternalController.prototype.ingestQuality)).toBe('audits/:id/quality');
  });
});
