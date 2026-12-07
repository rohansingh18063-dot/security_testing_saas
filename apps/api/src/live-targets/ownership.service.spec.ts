import { LIVE_ABUSE_LIMITS } from '@audit/shared';
import { LiveAuditService } from './live-audit.service';
import type { HttpFetchPort, PinnedFetchRequest, PinnedFetchResponse } from './pinned-connect';
import { challengeFor, OwnershipService, safeEqual } from './ownership.service';
import type { LiveTargetsRepo } from './live-targets.repo';
import { FakeDns, FakeRepo, fakeDb, makeTarget, ORG, PUBLIC_IP, TARGET_ID, TOKEN43, USER } from './test-support';

class FakeHttp implements HttpFetchPort {
  requests: PinnedFetchRequest[] = [];
  constructor(private readonly responses: Partial<PinnedFetchResponse>[]) {}
  async getOnce(req: PinnedFetchRequest): Promise<PinnedFetchResponse> {
    this.requests.push(req);
    const r = this.responses[Math.min(this.requests.length - 1, this.responses.length - 1)]!;
    return { status: 200, body: '', truncated: false, ...r };
  }
}

function setup(http: FakeHttp, dns = new FakeDns()) {
  const repo = new FakeRepo();
  repo.targets.set(TARGET_ID, makeTarget({ status: 'pending_verification', verifiedMethod: null, verifiedAt: null, verificationExpiresAt: null }));
  const db = fakeDb();
  const asRepo = repo as unknown as LiveTargetsRepo;
  const svc = new OwnershipService(db as never, asRepo, new LiveAuditService(db as never, asRepo), dns, http);
  return { repo, dns, svc };
}

describe('challengeFor', () => {
  it('builds the DNS TXT and well-known instructions from the target', () => {
    const c = challengeFor(makeTarget({ port: 8443 }));
    expect(c.dnsTxt).toEqual({ name: '_audit-verify.shop.example-customer.com', value: `audit-verify=${TOKEN43}` });
    expect(c.wellKnownFile.url).toBe('https://shop.example-customer.com:8443/.well-known/audit-verify.txt');
    expect(c.wellKnownFile.body).toBe(TOKEN43);
  });
});

describe('OwnershipService.verify: file method', () => {
  it('verifies when the file body is exactly the token, connecting only to the pinned IP', async () => {
    const http = new FakeHttp([{ body: `${TOKEN43}\n` }]);
    const { svc, repo } = setup(http);
    expect(await svc.verify(ORG, USER, TARGET_ID, 'well_known_file')).toEqual({ verified: true, outcome: 'verified' });
    expect(http.requests[0]).toMatchObject({ pinnedIp: PUBLIC_IP, path: '/.well-known/audit-verify.txt' });
    expect(repo.targets.get(TARGET_ID)!.status).toBe('verified');
    expect(repo.attempts).toEqual([{ outcome: 'verified' }]);
  });

  it('does not verify on a wrong token, a 404, a non-200, or an oversized body', async () => {
    for (const [resp, outcome] of [
      [{ body: 'B'.repeat(43) }, 'token_mismatch'],
      [{ status: 404 }, 'not_found'],
      [{ status: 500 }, 'error'],
      [{ body: TOKEN43, truncated: true }, 'token_mismatch'],
    ] as const) {
      const { svc, repo } = setup(new FakeHttp([resp]));
      expect((await svc.verify(ORG, USER, TARGET_ID, 'well_known_file'))!.outcome).toBe(outcome);
      expect(repo.targets.get(TARGET_ID)!.status).toBe('pending_verification');
    }
  });

  it('refuses a redirect to another host (open-redirect / SSRF trick) and does not follow it', async () => {
    const http = new FakeHttp([{ status: 302, location: 'http://169.254.169.254/latest/meta-data/' }]);
    const { svc } = setup(http);
    expect((await svc.verify(ORG, USER, TARGET_ID, 'well_known_file'))!.outcome).toBe('redirect_refused');
    expect(http.requests).toHaveLength(1);
  });

  it('follows at most 3 same-origin hops', async () => {
    const http = new FakeHttp([{ status: 301, location: '/a' }]); // redirects forever
    const { svc } = setup(http);
    expect((await svc.verify(ORG, USER, TARGET_ID, 'well_known_file'))!.outcome).toBe('redirect_refused');
    expect(http.requests).toHaveLength(4); // first request + 3 followed hops, then refusal
  });

  it('never fetches when the host resolves to a private or metadata address', async () => {
    const http = new FakeHttp([{ body: TOKEN43 }]);
    const { svc, repo } = setup(http, new FakeDns([[{ address: '169.254.169.254', family: 4 }]]));
    expect((await svc.verify(ORG, USER, TARGET_ID, 'well_known_file'))!.outcome).toBe('blocked_address');
    expect(http.requests).toHaveLength(0);
    expect(repo.targets.get(TARGET_ID)!.status).toBe('pending_verification');
  });
});

describe('OwnershipService.verify: DNS method', () => {
  it('verifies on the exact TXT value and rejects missing or different values', async () => {
    const { svc, dns, repo } = setup(new FakeHttp([{}]));
    dns.txt = [];
    expect((await svc.verify(ORG, USER, TARGET_ID, 'dns_txt'))!.outcome).toBe('not_found');
    dns.txt = [`audit-verify=${'B'.repeat(43)}`, 'v=spf1 -all'];
    expect((await svc.verify(ORG, USER, TARGET_ID, 'dns_txt'))!.outcome).toBe('token_mismatch');
    dns.txt = ['v=spf1 -all', `audit-verify=${TOKEN43}`];
    expect(await svc.verify(ORG, USER, TARGET_ID, 'dns_txt')).toEqual({ verified: true, outcome: 'verified' });
    expect(repo.targets.get(TARGET_ID)!.status).toBe('verified');
  });
});

describe('OwnershipService.verify: abuse controls and audit', () => {
  it('rate limits attempts per target per hour', async () => {
    const { svc, repo } = setup(new FakeHttp([{ status: 404 }]));
    for (let i = 0; i < LIVE_ABUSE_LIMITS.maxVerificationAttemptsPerTargetPerHour; i++) {
      await svc.verify(ORG, USER, TARGET_ID, 'well_known_file');
    }
    expect((await svc.verify(ORG, USER, TARGET_ID, 'well_known_file'))!.outcome).toBe('rate_limited');
    expect(repo.attempts.at(-1)).toEqual({ outcome: 'rate_limited' });
  });

  it('writes an audit row for every attempt and returns null for unknown or revoked targets', async () => {
    const { svc, repo } = setup(new FakeHttp([{ status: 404 }]));
    await svc.verify(ORG, USER, TARGET_ID, 'well_known_file');
    expect(repo.audits).toContainEqual(expect.objectContaining({ action: 'verification_attempt', outcome: 'refused', reasonCode: 'not_found' }));
    repo.targets.get(TARGET_ID)!.status = 'revoked';
    expect(await svc.verify(ORG, USER, TARGET_ID, 'well_known_file')).toBeNull();
    expect(await svc.verify(ORG, USER, '44444444-4444-4444-8444-444444444444', 'dns_txt')).toBeNull();
  });
});

describe('safeEqual', () => {
  it('compares equal-length strings and rejects different lengths without throwing', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
