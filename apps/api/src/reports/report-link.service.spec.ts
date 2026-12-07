import { ReportLinkService } from './report-link.service';
import { reportObjectKey } from './report-keys';

const REPORT = '11111111-1111-4111-8111-111111111111';
const OTHER_REPORT = '11111111-1111-4111-8111-111111111112';
const USER = '22222222-2222-4222-8222-222222222222';
const OTHER_USER = '22222222-2222-4222-8222-222222222223';
const ORG = '33333333-3333-4333-8333-333333333333';
const FAKE_SECRET = 'test-only-report-url-secret-0123456789abcdef';

const svc = (...args: [secret?: string]) =>
  new ReportLinkService({ get: () => (args.length === 0 ? FAKE_SECRET : args[0]) } as never);

describe('ReportLinkService', () => {
  const now = new Date('2026-01-01T00:00:00Z');

  it('accepts a fresh token for the same report and user', () => {
    const s = svc();
    const { token, expiresAt } = s.sign(REPORT, USER, now);
    expect(expiresAt.getTime() - now.getTime()).toBe(300_000);
    expect(s.verify(token, REPORT, USER, new Date(now.getTime() + 60_000))).toBe(true);
  });

  it('rejects an expired token (5 minute TTL)', () => {
    const s = svc();
    const { token } = s.sign(REPORT, USER, now);
    expect(s.verify(token, REPORT, USER, new Date(now.getTime() + 300_000))).toBe(false);
    expect(s.verify(token, REPORT, USER, new Date(now.getTime() + 3_600_000))).toBe(false);
  });

  it('rejects a token used by another user or for another report', () => {
    const s = svc();
    const { token } = s.sign(REPORT, USER, now);
    expect(s.verify(token, REPORT, OTHER_USER, now)).toBe(false);
    expect(s.verify(token, OTHER_REPORT, USER, now)).toBe(false);
  });

  it('rejects tampering: changed expiry, changed mac, truncated, garbage, non-strings', () => {
    const s = svc();
    const { token } = s.sign(REPORT, USER, now);
    const [exp, mac] = token.split('.') as [string, string];
    expect(s.verify(`${Number(exp) + 3600}.${mac}`, REPORT, USER, now)).toBe(false); // extended expiry
    const flipped = mac.slice(0, -1) + (mac.endsWith('A') ? 'B' : 'A');
    expect(s.verify(`${exp}.${flipped}`, REPORT, USER, now)).toBe(false);
    expect(s.verify(`${exp}.${mac.slice(0, 20)}`, REPORT, USER, now)).toBe(false);
    expect(s.verify('', REPORT, USER, now)).toBe(false);
    expect(s.verify('not-a-token', REPORT, USER, now)).toBe(false);
    expect(s.verify(undefined, REPORT, USER, now)).toBe(false);
    expect(s.verify(['a'], REPORT, USER, now)).toBe(false);
  });

  it('a token signed with another secret does not verify', () => {
    const { token } = svc('another-test-only-secret-0123456789abcdefgh').sign(REPORT, USER, now);
    expect(svc().verify(token, REPORT, USER, now)).toBe(false);
  });

  it('refuses to work without a configured secret', () => {
    expect(() => svc(undefined).sign(REPORT, USER, now)).toThrow();
    expect(() => svc('short').sign(REPORT, USER, now)).toThrow();
  });
});

describe('reportObjectKey', () => {
  it('builds tenants/<org>/reports/<id>.<ext> from validated parts', () => {
    expect(reportObjectKey(ORG, REPORT, 'html')).toBe(`tenants/${ORG}/reports/${REPORT}.html`);
    expect(reportObjectKey(ORG, REPORT, 'csv')).toMatch(/\.csv$/);
  });

  it('rejects path tricks and unknown formats', () => {
    expect(() => reportObjectKey('../x', REPORT, 'html')).toThrow();
    expect(() => reportObjectKey(ORG, `${REPORT}/../../a`, 'html')).toThrow();
    expect(() => reportObjectKey(ORG, REPORT, 'exe' as never)).toThrow();
    expect(() => reportObjectKey(ORG, REPORT, 'constructor' as never)).toThrow();
  });
});
