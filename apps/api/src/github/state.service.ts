import { Injectable } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getStateSecret } from './github.config';

/**
 * Signed, expiring "state" value for the GitHub App install round trip (CSRF protection for
 * GET /v1/github/callback).
 * Format: base64url(JSON{v,u,o,n,exp}) + '.' + base64url(HMAC-SHA256(GITHUB_STATE_SECRET, payloadPart)).
 *   u = session user id, o = org id, n = random nonce, exp = unix seconds.
 * The callback requires the state's user AND org to equal the CURRENT session, so a state minted for one user
 * cannot be replayed into another user's browser.
 *
 * Single-use is enforced by the caller (GithubService.linkInstallation) through the github_install_state_nonces
 * table (migration 0035): verify() returns the nonce and the callback records it; a second use is refused.
 */

export const STATE_TTL_SECONDS = 10 * 60;
const MAX_STATE_LENGTH = 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The only error verify throws for bad input. Messages never echo state content. */
export class InvalidStateError extends Error {
  constructor(reason: string) {
    super(`Invalid state: ${reason}`);
    this.name = 'InvalidStateError';
  }
}

const mac = (secret: string, part: string): Buffer => createHmac('sha256', secret).update(part).digest();

@Injectable()
export class StateService {
  /** nowSec is injectable for tests. */
  sign(binding: { userId: string; orgId: string }, nowSec: number = Math.floor(Date.now() / 1000)): string {
    if (!UUID_RE.test(binding.userId) || !UUID_RE.test(binding.orgId)) throw new Error('userId and orgId must be UUIDs');
    const payload = {
      v: 1,
      u: binding.userId,
      o: binding.orgId,
      n: randomBytes(16).toString('hex'),
      exp: nowSec + STATE_TTL_SECONDS,
    };
    const part = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${part}.${mac(getStateSecret(), part).toString('base64url')}`;
  }

  /** Throws InvalidStateError unless the state is authentic, unexpired and bound to the expected user + org. */
  verify(
    state: string,
    expected: { userId: string; orgId: string },
    nowSec: number = Math.floor(Date.now() / 1000),
  ): { nonce: string; exp: number } {
    if (typeof state !== 'string' || state.length === 0 || state.length > MAX_STATE_LENGTH) {
      throw new InvalidStateError('malformed');
    }
    const parts = state.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new InvalidStateError('malformed');
    const [part, sigPart] = parts as [string, string];

    // Signature first (equal-length check + timingSafeEqual): nothing attacker-controlled is parsed before it authenticates.
    const want = mac(getStateSecret(), part);
    const given = Buffer.from(sigPart, 'base64url');
    if (given.length !== want.length || !timingSafeEqual(given, want)) throw new InvalidStateError('bad signature');

    let data: { v?: unknown; u?: unknown; o?: unknown; n?: unknown; exp?: unknown } | null;
    try {
      data = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as typeof data;
    } catch {
      throw new InvalidStateError('malformed');
    }
    if (
      typeof data !== 'object' ||
      data === null ||
      data.v !== 1 ||
      typeof data.u !== 'string' ||
      typeof data.o !== 'string' ||
      typeof data.n !== 'string' ||
      typeof data.exp !== 'number' ||
      !Number.isFinite(data.exp)
    ) {
      throw new InvalidStateError('malformed');
    }
    if (data.exp <= nowSec) throw new InvalidStateError('expired');
    // The ids are public identifiers (the signature already proved authenticity), so a plain compare is fine.
    if (data.u.toLowerCase() !== expected.userId.toLowerCase() || data.o.toLowerCase() !== expected.orgId.toLowerCase()) {
      throw new InvalidStateError('wrong user or organization');
    }
    if (data.n.length < 8 || data.n.length > 128) throw new InvalidStateError('malformed');
    return { nonce: data.n, exp: data.exp };
  }
}
