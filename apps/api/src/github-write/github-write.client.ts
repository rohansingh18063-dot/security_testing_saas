import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { isValidRepoFullName } from '@audit/shared';
// Reused from the live GitHub module by name (not edited): config, App JWT and the secret-free error type.
import { buildAppJwt, GithubApiError } from '../github/github-app.client';
import { getGithubConfig } from '../github/github.config';
import { assertCreatableRef, assertFixBranch, assertWriteTokenRequest, buildWriteTokenRequest, GithubWriteRefusal } from './write-guards';

/**
 * GitHub write client: the only code in the platform that can change a GitHub repository.
 *
 * What it can do (and nothing else):
 *   mintWriteToken   POST /app/installations/{id}/access_tokens    token for ONE repo, contents+pull_requests write
 *   getRepo          GET  /repos/{repo}                             default branch (authoritative at write time)
 *   getCommitTree    GET  /repos/{repo}/git/commits/{sha}
 *   createBlob       POST /repos/{repo}/git/blobs                   unreferenced object, harmless on its own
 *   createTree       POST /repos/{repo}/git/trees
 *   createCommit     POST /repos/{repo}/git/commits                 unreferenced until a ref points at it
 *   createBranch     POST /repos/{repo}/git/refs                    CREATE only, name must be audit/fix-<12 hex>
 *   createPullRequest POST /repos/{repo}/pulls
 * There is deliberately NO method that updates or deletes a ref, merges, pushes to an existing branch, or edits
 * contents through the "contents" API. A force-push or a default-branch push therefore cannot be expressed; a test
 * pins the method list (github-write.client.spec.ts).
 *
 * Secrets: the installation token is a function argument / local variable only. It is never stored, never logged and never
 * part of an error: GithubApiError carries the HTTP status and a fixed label. Responses are parsed with zod and only
 * the fields below are read. Same transport hardening as the live client (timeout, size cap, no redirects, https base).
 *
 * UNVERIFIED (written from memory of the public REST docs, API version 2022-11-28; nothing was run against GitHub):
 *  - tree entries with `sha: null` delete a file;
 *  - POST /git/refs answers 422 when the ref already exists;
 *  - repository_ids + permissions in the token request narrow the token as described.
 * TODO(pin on first install): verify each against a real test repository before enabling the feature flag.
 */

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const GITHUB_API_VERSION = '2022-11-28';
const USER_AGENT = 'audit-platform-github-app';

const TokenSchema = z.object({ token: z.string().min(1), expires_at: z.string().min(1) });
const RepoSchema = z.object({ id: z.number().int().positive(), full_name: z.string(), default_branch: z.string().min(1).max(255) });
const CommitSchema = z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/), tree: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }) });
const ShaSchema = z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) });
const RefSchema = z.object({ object: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }) });
const PrSchema = z.object({ number: z.number().int().positive(), head: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }) });

export type TreeEntry = { path: string; mode: '100644' | '100755'; sha: string | null };

function assertNumericId(name: string, v: string | number): string {
  const s = String(v);
  if (!/^\d{1,20}$/.test(s)) throw new Error(`${name} must be numeric`);
  return s;
}
function repoPath(fullName: string): string {
  if (!isValidRepoFullName(fullName)) throw new Error('invalid repository name');
  return fullName;
}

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

type Auth = { kind: 'app' } | { kind: 'installation'; token: string };

@Injectable()
export class GithubWriteClient {
  /** One request. `label` is fixed and secret-free; the real path never reaches an error message. */
  private async request<T>(
    label: string,
    schema: z.ZodType<T>,
    path: string,
    auth: Auth,
    init: { method?: 'GET' | 'POST'; body?: unknown } = {},
  ): Promise<T> {
    const cfg = getGithubConfig();
    const bearer = auth.kind === 'app' ? buildAppJwt(cfg) : auth.token;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let res: Response;
    let text: string;
    try {
      res = await globalThis.fetch(`${cfg.apiBase}${path}`, {
        method: init.method ?? 'GET',
        redirect: 'manual', // a redirect is a failure; credentials must not follow it
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${bearer}`,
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
      throw new GithubApiError(0, label); // original error dropped on purpose: it could echo the URL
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
    // zod's message is not forwarded: for the token call it could quote the secret.
    if (!parsed.success) throw new GithubApiError(res.status, `${label} (unexpected shape)`);
    return parsed.data;
  }

  /**
   * Mints a token for exactly one repository with contents:write + pull_requests:write + metadata:read.
   * The request body is built by buildWriteTokenRequest and re-asserted right before sending.
   * A 422/403 from GitHub means the installation has not accepted the write permissions (caller maps it to
   * github_permission_missing). The returned token is a secret: keep it in a local variable, never log it.
   */
  async mintWriteToken(installationId: string | number, githubRepoId: number): Promise<string> {
    const id = assertNumericId('installationId', installationId);
    const body = buildWriteTokenRequest(githubRepoId);
    assertWriteTokenRequest(body);
    const t = await this.request('create write token', TokenSchema, `/app/installations/${id}/access_tokens`, { kind: 'app' }, { method: 'POST', body });
    return t.token;
  }

  async getRepo(token: string, fullName: string): Promise<{ id: number; defaultBranch: string }> {
    const r = await this.request('get repository', RepoSchema, `/repos/${repoPath(fullName)}`, { kind: 'installation', token });
    return { id: r.id, defaultBranch: r.default_branch };
  }

  /** Confirms the audited commit exists and returns its tree sha (the base of the new tree). */
  async getCommitTree(token: string, fullName: string, commitSha: string): Promise<string> {
    if (!/^[0-9a-f]{40}$/.test(commitSha)) throw new Error('invalid commit sha');
    const c = await this.request('get commit', CommitSchema, `/repos/${repoPath(fullName)}/git/commits/${commitSha}`, { kind: 'installation', token });
    return c.tree.sha;
  }

  /** Blob content is sent as UTF-8 text (binary patches are refused upstream). */
  async createBlob(token: string, fullName: string, content: string): Promise<string> {
    const r = await this.request('create blob', ShaSchema, `/repos/${repoPath(fullName)}/git/blobs`, { kind: 'installation', token }, {
      method: 'POST',
      body: { content, encoding: 'utf-8' },
    });
    return r.sha;
  }

  async createTree(token: string, fullName: string, baseTreeSha: string, entries: TreeEntry[]): Promise<string> {
    if (!/^[0-9a-f]{40}$/.test(baseTreeSha)) throw new Error('invalid tree sha');
    const r = await this.request('create tree', ShaSchema, `/repos/${repoPath(fullName)}/git/trees`, { kind: 'installation', token }, {
      method: 'POST',
      body: { base_tree: baseTreeSha, tree: entries.map((e) => ({ path: e.path, mode: e.mode, type: 'blob', sha: e.sha })) },
    });
    return r.sha;
  }

  /** Commit with one parent (the audited commit). It is unreachable until createBranch points a new ref at it. */
  async createCommit(token: string, fullName: string, message: string, treeSha: string, parentSha: string): Promise<string> {
    if (!/^[0-9a-f]{40}$/.test(treeSha) || !/^[0-9a-f]{40}$/.test(parentSha)) throw new Error('invalid sha');
    const r = await this.request('create commit', ShaSchema, `/repos/${repoPath(fullName)}/git/commits`, { kind: 'installation', token }, {
      method: 'POST',
      body: { message, tree: treeSha, parents: [parentSha] },
    });
    return r.sha;
  }

  /**
   * CREATES refs/heads/<branch> pointing at commitSha. Only audit/fix-<12 hex> is accepted (guard), and the call is a
   * POST, which GitHub rejects when the ref exists, so an existing branch is never moved (no force). A 422 surfaces as
   * GithubWriteRefusal('branch_already_exists').
   */
  async createBranch(token: string, fullName: string, branch: string, commitSha: string, ctx: { defaultBranch: string }): Promise<void> {
    assertFixBranch(branch, { defaultBranch: ctx.defaultBranch, baseBranch: ctx.defaultBranch });
    const ref = `refs/heads/${branch}`;
    assertCreatableRef(ref);
    if (!/^[0-9a-f]{40}$/.test(commitSha)) throw new Error('invalid commit sha');
    try {
      await this.request('create branch', RefSchema, `/repos/${repoPath(fullName)}/git/refs`, { kind: 'installation', token }, {
        method: 'POST',
        body: { ref, sha: commitSha },
      });
    } catch (err) {
      if (err instanceof GithubApiError && err.status === 422) throw new GithubWriteRefusal('branch_already_exists');
      throw err;
    }
  }

  /** Opens the PR from the fix branch into the default branch. Not a draft (drafts are not available on every plan; unverified). */
  async createPullRequest(
    token: string,
    fullName: string,
    p: { title: string; body: string; head: string; base: string },
  ): Promise<{ number: number; headSha: string }> {
    assertFixBranch(p.head, { defaultBranch: p.base, baseBranch: p.base });
    const r = await this.request('create pull request', PrSchema, `/repos/${repoPath(fullName)}/pulls`, { kind: 'installation', token }, {
      method: 'POST',
      body: { title: p.title, body: p.body, head: p.head, base: p.base, maintainer_can_modify: false },
    });
    return { number: r.number, headSha: r.head.sha };
  }
}
