import type { GithubInstallationDto } from '@audit/shared';

/** Pure mapping helpers (no Nest, no DB), kept apart so they are cheap to import from tests and the webhook. */

type Level3 = 'read' | 'write' | 'none';

/**
 * GitHub reports permission levels as strings ('read' | 'write' | 'admin' for some). Anything not recognised maps
 * to the LEAST privileged reading for display, except 'admin', which is shown as write (it can write).
 * Pure, exported for tests.
 */
export function mapPermissions(raw: Record<string, unknown> | null | undefined): GithubInstallationDto['permissions'] {
  const lvl = (v: unknown): Level3 => (v === 'write' || v === 'admin' ? 'write' : v === 'read' ? 'read' : 'none');
  const r = raw ?? {};
  return {
    contents: lvl(r.contents),
    metadata: r.metadata === 'read' || r.metadata === 'write' || r.metadata === 'admin' ? 'read' : 'none',
    pullRequests: lvl(r.pull_requests),
  };
}

export interface InstallationRow {
  id: string;
  account_login: string;
  account_type: string;
  repository_selection: string;
  permissions: Record<string, unknown> | null;
  created_at: Date | string;
}

export const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

/** Pure, exported for tests. The GitHub installation id is deliberately not part of the DTO. */
export function toInstallationDto(r: InstallationRow): GithubInstallationDto {
  return {
    id: r.id,
    accountLogin: r.account_login,
    accountType: r.account_type === 'Organization' ? 'Organization' : 'User',
    repositorySelection: r.repository_selection === 'selected' ? 'selected' : 'all',
    permissions: mapPermissions(r.permissions),
    createdAt: iso(r.created_at),
  };
}

