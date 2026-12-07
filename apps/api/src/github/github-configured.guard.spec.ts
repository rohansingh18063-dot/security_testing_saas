import { HttpException } from '@nestjs/common';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { GITHUB_NOT_CONFIGURED_CODE, GithubConfiguredGuard, GithubNotConfiguredException } from './github-configured.guard';
import { GITHUB_APP_ENV_NAMES, isGithubConfigured } from './github.config';

const full: NodeJS.ProcessEnv = {
  GITHUB_APP_ID: '1',
  GITHUB_APP_SLUG: 'x',
  GITHUB_APP_PRIVATE_KEY: 'k',
  GITHUB_WEBHOOK_SECRET: 'w'.repeat(32),
  GITHUB_STATE_SECRET: 's'.repeat(32),
};

describe('isGithubConfigured', () => {
  it('needs the whole group; blank counts as unset', () => {
    expect(isGithubConfigured({})).toBe(false);
    expect(isGithubConfigured(full)).toBe(true);
    for (const n of GITHUB_APP_ENV_NAMES) expect(isGithubConfigured({ ...full, [n]: '  ' })).toBe(false);
    for (const n of GITHUB_APP_ENV_NAMES) expect(isGithubConfigured({ ...full, [n]: undefined })).toBe(false);
  });
});

describe('GithubConfiguredGuard', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const n of GITHUB_APP_ENV_NAMES) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  });

  it('answers 503 github_not_configured when the group is not set', () => {
    for (const n of GITHUB_APP_ENV_NAMES) delete process.env[n];
    let err: unknown;
    try {
      new GithubConfiguredGuard().canActivate();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(GithubNotConfiguredException);
    expect((err as HttpException).getStatus()).toBe(503);
    expect((err as HttpException).getResponse()).toMatchObject({ code: GITHUB_NOT_CONFIGURED_CODE });
  });

  it('lets the request through when everything is set', () => {
    Object.assign(process.env, full);
    expect(new GithubConfiguredGuard().canActivate()).toBe(true);
  });
});

describe('HttpExceptionFilter and the 503', () => {
  function run(exception: unknown) {
    const json = jest.fn();
    const res = { status: jest.fn().mockReturnValue({ json }) };
    const host = { switchToHttp: () => ({ getRequest: () => ({ headers: {} }), getResponse: () => res }) };
    new HttpExceptionFilter().catch(exception, host as never);
    return {
      status: res.status.mock.calls[0]![0] as number,
      body: json.mock.calls[0]![0] as { error: { code: string; message: string } },
    };
  }

  it('passes exactly the not-configured 503 through with a fixed message', () => {
    const r = run(new GithubNotConfiguredException());
    expect(r.status).toBe(503);
    expect(r.body.error).toMatchObject({ code: 'github_not_configured', message: 'GitHub integration is not configured' });
  });

  it('keeps every other 5xx body generic', () => {
    const r = run(new HttpException({ code: 'something_else', message: 'secret detail' }, 503));
    expect(r.status).toBe(503);
    expect(r.body.error).toMatchObject({ code: 'internal_error', message: 'Internal error' });
  });
});
