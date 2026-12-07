import { HttpException, HttpStatus } from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

function run(exception: unknown): { status: number; body: { error: { code: string; message: string } } } {
  let out = { status: 0, body: undefined as never };
  const res = {
    status(s: number) {
      out.status = s;
      return this;
    },
    json(b: never) {
      out.body = b;
    },
  };
  const host = { switchToHttp: () => ({ getRequest: () => ({ headers: {} }), getResponse: () => res }) };
  new HttpExceptionFilter().catch(exception, host as never);
  return out;
}

describe('HttpExceptionFilter feature-off 503 passthrough', () => {
  it.each([
    ['github_not_configured', 'GitHub integration is not configured'],
    ['ai_disabled', 'AI features are switched off'],
    ['ai_provider_unavailable', 'AI analysis is unavailable right now'],
    ['live_scan_disabled', 'Live scanning is switched off'],
    ['mode_b_disabled', 'Running tests in a sandbox is switched off'],
    ['verification_unavailable', 'Verification is not available right now.'],
    ['feature_disabled', 'This feature is switched off on this platform'],
  ])('lets 503 %s through with fixed text', (code, message) => {
    const r = run(new HttpException({ code, message: 'SECRET internal text' }, HttpStatus.SERVICE_UNAVAILABLE));
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe(code);
    expect(r.body.error.message).toBe(message);
  });

  it('keeps every other 5xx generic, including unknown codes and prototype keys', () => {
    for (const code of ['db_down', 'constructor', '__proto__', 'toString']) {
      const r = run(new HttpException({ code, message: 'leaky detail' }, HttpStatus.SERVICE_UNAVAILABLE));
      expect(r.body.error.code).toBe('internal_error');
      expect(r.body.error.message).toBe('Internal error');
    }
    const r500 = run(new HttpException({ code: 'ai_disabled', message: 'x' }, HttpStatus.INTERNAL_SERVER_ERROR));
    expect(r500.body.error.code).toBe('internal_error');
  });

  it('still passes machine codes on 4xx', () => {
    const r = run(new HttpException({ code: 'budget_exceeded', message: 'Too many' }, HttpStatus.TOO_MANY_REQUESTS));
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('budget_exceeded');
  });
});
