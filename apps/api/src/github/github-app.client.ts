import { Injectable } from '@nestjs/common';
import { createPrivateKey, sign as cryptoSign } from 'node:crypto';
import { z } from 'zod';
import { getGithubConfig, getGithubOAuthConfig } from './github.config';
import type { GithubConfig } from './github.config';

/**
 * Minimal GitHub App client built on node:crypto and the global fetch (no Octokit).
 *
 * Safety rules enforced here:
 *  - tokens (App JWT, installation tokens) are never logged and never put in an error message; GithubApiError
 *    carries the HTTP status and a fixed route label only, never the URL path, headers or response body;
 *  - every request has a timeout and a response size cap; redirects are not followed;
 *  - the base URL comes from GITHUB_API_BASE and must be https (see github.config.ts);
 *  - URL path segments are validated (numeric ids, owner/name charset, encoded branch segments) before use.
 *
 * GitHub API details below are written from memory of the public REST docs (API version 2022-11-28) and have NOT
 * been verified against a live GitHub in this build. Where uncertain it is said in a comment.
 */

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const GITHUB_API_VERSION = '2022-11-28';
const USER_AGENT = 'audit-platform-github-app'; // GitHub requires a User-Agent; generic on purpose.
const PER_PAGE = 100;
const MAX_REPO_PAGES = 10; // up to 1000 repositories per installation
const MAX_BRANCH_PAGES = 3; // up to 300 branches
const COMMITS_LIMIT = 30;

/** HTTP failure from GitHub (or a network/timeout/size failure with status 0). Never contains secrets. */
export class GithubApiError extends Error {
  constructor(
    readonly status: number,
    label: string,
  ) {
    super(`GitHub API call failed (${status || 'network'}) for ${label}`);
    this.name = 'GithubApiError';
  }
}

// ---------------------------------------------------------------------------- App JWT

const b64url = (v: Buffer | string): string => Buffer.from(v).toString('base64url');

/**
 * Builds the App JWT (RS256). Claims: iss = App id, iat = now - 60 s (allows for clock drift, as GitHub's docs
 * recommend), exp = now + 540 s. GitHub rejects exp more than 10 minutes in the future, so 9 minutes stays inside
 * the limit even with skew. Pure apart from `nowSec`, which tests inject.
 */
export function buildAppJwt(cfg: Pick<GithubConfig, 'appId' | 'privateKeyPem'>, nowSec: number = Math.floor(Date.now() / 1000)): string {
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = { iat: nowSec - 60, exp: nowSec + 540, iss: cfg.appId };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  // crypto.sign with 'RSA-SHA256' on an RSA key = RSASSA-PKCS1-v1_5 + SHA-256 = JWT RS256.
  // createPrivateKey accepts PKCS#1 ("BEGIN RSA PRIVATE KEY", what GitHub issues) and PKCS#8 PEM.
  const key = createPrivateKey(cfg.privateKeyPem);
  const signature = cryptoSign('RSA-SHA256', Buffer.from(signingInput), key);
  return `${signingInput}.${b64url(signature)}`;
}

// ------------------------------------------------------------ response shapes (trusted for structure only)

const PermLevel = z.string().optional();
const InstallationSchema = z.object({
  id: z.number().int().positive(),
  account: z.object({ login: z.string().min(1).max(100), type: z.string() }).nullable(),
  repository_selection: z.enum(['all', 'selected']),
  permissions: z.object({ contents: PermLevel, metadata: PermLevel, pull_requests: PermLevel }).passthrough(),
  suspended_at: z.string().nullable().optional(),
});
export type GithubInstallation = z.infer<typeof InstallationSchema>;

const TokenSchema = z.object({ token: z.string().min(1), expires_at: z.string().min(1) });

const RepoSchema = z.object({
  id: z.number().int().positive(),
  full_name: z.string().min(3).max(300),
  default_branch: z.string().min(1).max(255),
  private: z.boolean(),
});
export type GithubRepoRaw = z.infer<typeof RepoSchema>;
const RepoListSchema = z.object({ repositories: z.array(RepoSchema) });

const BranchListSchema = z.array(z.object({ name: z.string().min(1).max(255), commit: z.object({ sha: z.string() }) }));

const CommitListSchema = z.array(
  z.object({
    sha: z.string(),
    commit: z.object({
      message: z.string(),
      // author can be null for odd commits; fall back to the committer date.
      author: z.object({ date: z.string() }).nullable().optional(),
      committer: z.object({ date: z.string() }).nullable().optional(),
    }),
  }),
);
export type GithubCommitRaw = z.infer<typeof CommitListSchema>[number];

const RefSchema = z.object({ object: z.object({ sha: z.string() }) });
const CommitSchema = z.object({ sha: z.string() });

const OAuthTokenSchema = z.object({ access_token: z.string().min(1) });
const UserSchema = z.object({ id: z.number().int().positive(), login: z.string().min(1).max(100) });
const UserInstallationsSchema = z.object({
  installations: z.array(z.object({ id: z.number().int().positive() })),
});
const MAX_USER_INSTALLATION_PAGES = 10;

type Auth = { kind: 'app' } | { kind: 'installation'; token: string } | { kind: 'user'; token: string } | { kind: 'none' };

const OWNER_REPO_RE = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;

function assertNumericId(name: string, v: string | number): string {
  const s = String(v);
  if (!/^\d{1,20}$/.test(s)) throw new Error(`${name} must be numeric`);
  return s;
}

/** Validates "owner/name" and returns it for use in a path (the charset needs no encoding). */
function repoPath(fullName: string): string {
  if (!OWNER_REPO_RE.test(fullName) || fullName.split('/').some((p) => p === '.' || p === '..')) {
    throw new Error('invalid repository name');
  }
  return fullName;
}

/** Branch names may contain '/', which GitHub accepts inside a ref path; each segment is encoded. */
function encodeRef(branch: string): string {
  return branch.split('/').map(encodeURIComponent).join('/');
}

/** Reads the body but gives up (cancelling the stream) once more than maxBytes arrive. */
async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new GithubApiError(0, 'response too large');
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new GithubApiError(0, 'response too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

@Injectable()
export class GithubAppClient {
  /**
   * One request. `label` is a fixed, secret-free description used in errors (never the real path).
   * The global fetch is resolved at call time so tests can replace it.
   */
  private async request<T>(
    label: string,
    schema: z.ZodType<T>,
    path: string,
    auth: Auth,
    init: { method?: 'GET' | 'POST'; body?: unknown; base?: 'api' | 'oauth' } = {},
  ): Promise<T> {
    const cfg = getGithubConfig();
    const baseUrl = init.base === 'oauth' ? getGithubOAuthConfig().oauthBase : cfg.apiBase;
    const bearer = auth.kind === 'app' ? buildAppJwt(cfg) : auth.kind === 'none' ? null : auth.token;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let res: Response;
    let text: string;
    try {
      res = await globalThis.fetch(`${baseUrl}${path}`, {
        method: init.method ?? 'GET',
        redirect: 'manual', // a redirect is treated as a failure below; credentials must not follow it
        signal: controller.signal,
        headers: {
          ...(bearer !== null ? { Authorization: `Bearer ${bearer}` } : {}),
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': GITHUB_API_VERSION,
          'User-Agent': USER_AGENT,
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
      if (res.status >= 300) {
        await res.body?.cancel().catch(() => undefined);
        throw new GithubApiError(res.status, label);
      }
      text = await readCapped(res, MAX_RESPONSE_BYTES);
    } catch (err) {
      if (err instanceof GithubApiError) throw err;
      // AbortError / network failure. The original error is dropped on purpose: it could echo the URL.
      throw new GithubApiError(0, label);
    } finally {
      clearTimeout(timer);
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new GithubApiError(res.status, `${label} (not JSON)`);
    }
    const parsed = schema.safeParse(json);
    // Do not include the zod message: it can quote response fields (which, for the token call, is the secret).
    if (!parsed.success) throw new GithubApiError(res.status, `${label} (unexpected shape)`);
    return parsed.data;
  }

  /**
   * POST {oauth base}/login/oauth/access_token: exchanges the `code` GitHub appended to the setup redirect (OAuth on
   * install) for a user access token. The code is single-use and short-lived. GitHub answers 200 with an `error`
   * field for a bad/expired code; that fails the shape check here and surfaces as GithubApiError (no body echoed).
   * The returned token is a secret: callers must not log or store it.
   */
  async exchangeOAuthCode(code: string): Promise<{ accessToken: string }> {
    if (!/^[A-Za-z0-9._-]{1,256}$/.test(code)) throw new GithubApiError(0, 'exchange oauth code (bad code)');
    const oauth = getGithubOAuthConfig();
    const r = await this.request(
      'exchange oauth code',
      OAuthTokenSchema,
      '/login/oauth/access_token',
      { kind: 'none' },
      { method: 'POST', base: 'oauth', body: { client_id: oauth.clientId, client_secret: oauth.clientSecret, code } },
    );
    return { accessToken: r.access_token };
  }

  /** GET /user with a user token: the GitHub identity that completed the OAuth step. */
  async getAuthenticatedUser(userToken: string): Promise<{ id: number; login: string }> {
    return this.request('get user', UserSchema, '/user', { kind: 'user', token: userToken });
  }

  /**
   * GET /user/installations (user token), paged: true when that user can access the given installation. The user
   * token only lists installations the user can access, which is the ownership proof.
   */
  async userCanAccessInstallation(userToken: string, installationId: string | number): Promise<boolean> {
    const want = Number(assertNumericId('installationId', installationId));
    for (let page = 1; page <= MAX_USER_INSTALLATION_PAGES; page++) {
      const r = await this.request(
        'list user installations',
        UserInstallationsSchema,
        `/user/installations?per_page=${PER_PAGE}&page=${page}`,
        { kind: 'user', token: userToken },
      );
      if (r.installations.some((i) => i.id === want)) return true;
      if (r.installations.length < PER_PAGE) return false;
    }
    return false;
  }

  /** GET /app/installations/{id} with the App JWT: used to confirm an installation really exists. */
  async getInstallation(installationId: string | number): Promise<GithubInstallation> {
    const id = assertNumericId('installationId', installationId);
    return this.request('get installation', InstallationSchema, `/app/installations/${id}`, { kind: 'app' });
  }

  /**
   * POST /app/installations/{id}/access_tokens. Always sends an explicit permissions map (least privilege):
   * omitting it would give the token ALL permissions the App holds, including write. If the App was not granted a
   * requested permission GitHub answers 422 (assumed from the docs; surfaces here as GithubApiError(422)).
   * The returned token is a secret: callers must not log or store it.
   */
  async createInstallationToken(
    installationId: string | number,
    opts: { repositoryIds?: number[]; permissions: Record<string, 'read'> },
  ): Promise<{ token: string; expiresAt: string }> {
    const id = assertNumericId('installationId', installationId);
    const body: Record<string, unknown> = { permissions: opts.permissions };
    if (opts.repositoryIds) {
      if (opts.repositoryIds.length === 0 || opts.repositoryIds.some((r) => !Number.isSafeInteger(r) || r <= 0)) {
        throw new Error('repositoryIds must be positive integers');
      }
      body.repository_ids = opts.repositoryIds;
    }
    const t = await this.request('create installation token', TokenSchema, `/app/installations/${id}/access_tokens`, { kind: 'app' }, {
      method: 'POST',
      body,
    });
    return { token: t.token, expiresAt: t.expires_at };
  }

  /** Read-only token for browsing repos/branches/commits in the UI (metadata + contents read, never write). */
  browseToken(installationId: string | number): Promise<{ token: string; expiresAt: string }> {
    return this.createInstallationToken(installationId, { permissions: { metadata: 'read', contents: 'read' } });
  }

  /** GET /installation/repositories (installation token), paged. */
  async listRepos(token: string): Promise<{ repos: GithubRepoRaw[]; truncated: boolean }> {
    const repos: GithubRepoRaw[] = [];
    for (let page = 1; page <= MAX_REPO_PAGES; page++) {
      const r = await this.request(
        'list repositories',
        RepoListSchema,
        `/installation/repositories?per_page=${PER_PAGE}&page=${page}`,
        { kind: 'installation', token },
      );
      repos.push(...r.repositories);
      if (r.repositories.length < PER_PAGE) return { repos, truncated: false };
    }
    return { repos, truncated: true };
  }

  /** GET /repos/{owner}/{repo}/branches, paged. Entries with a malformed sha are skipped by the caller. */
  async listBranches(token: string, fullName: string): Promise<{ branches: { name: string; sha: string }[]; truncated: boolean }> {
    const repo = repoPath(fullName);
    const out: { name: string; sha: string }[] = [];
    for (let page = 1; page <= MAX_BRANCH_PAGES; page++) {
      const r = await this.request('list branches', BranchListSchema, `/repos/${repo}/branches?per_page=${PER_PAGE}&page=${page}`, {
        kind: 'installation',
        token,
      });
      out.push(...r.map((b) => ({ name: b.name, sha: b.commit.sha })));
      if (r.length < PER_PAGE) return { branches: out, truncated: false };
    }
    return { branches: out, truncated: true };
  }

  /** GET /repos/{owner}/{repo}/commits?sha=<branch>: newest first (GitHub default order). */
  async listCommits(token: string, fullName: string, branch: string): Promise<GithubCommitRaw[]> {
    const repo = repoPath(fullName);
    return this.request(
      'list commits',
      CommitListSchema,
      `/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=${COMMITS_LIMIT}`,
      { kind: 'installation', token },
    );
  }

  /**
   * Resolves a branch to its head commit sha (commit pinning). Uses GET /git/ref/heads/{branch}; whether a branch
   * name containing '/' resolves correctly through this path was not verified against live GitHub.
   */
  async resolveBranchSha(token: string, fullName: string, branch: string): Promise<string> {
    const repo = repoPath(fullName);
    const r = await this.request('resolve branch', RefSchema, `/repos/${repo}/git/ref/heads/${encodeRef(branch)}`, {
      kind: 'installation',
      token,
    });
    return r.object.sha;
  }

  /** GET /repos/{owner}/{repo}/commits/{sha}: confirms a commit exists in this repository's network. */
  async getCommitSha(token: string, fullName: string, sha: string): Promise<string> {
    const repo = repoPath(fullName);
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('invalid commit sha');
    const r = await this.request('get commit', CommitSchema, `/repos/${repo}/commits/${sha}`, { kind: 'installation', token });
    return r.sha;
  }
}
