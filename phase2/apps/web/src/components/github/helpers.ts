// Pure helpers for the GitHub pieces of the web app (no React, unit-tested).

export interface GithubPermissionSet {
  contents: "read" | "write" | "none";
  metadata: "read" | "none";
  pullRequests: "read" | "write" | "none";
}

/** What the installation can do to the customer's code, in the words of Doc 09 section 4.11. */
export type AccessLevel = "read_only" | "can_write_branches" | "no_code_access" | "unknown";

/**
 * Maps the GitHub App permission set to one of our plain-language levels.
 * The contents permission decides: 'write' lets the app change branches, 'read'
 * does not. Anything we do not recognise is "unknown" rather than a guess,
 * because showing an unrecognised grant as "Read only" would understate access.
 */
export function accessLevel(p: GithubPermissionSet | null | undefined): AccessLevel {
  const contents: unknown = p?.contents;
  if (contents === "write") return "can_write_branches";
  if (contents === "read") return "read_only";
  if (contents === "none") return "no_code_access";
  return "unknown";
}

export function accessLabel(level: AccessLevel): string {
  switch (level) {
    case "read_only":
      return "Read only";
    case "can_write_branches":
      return "Can write branches";
    case "no_code_access":
      return "No code access";
    default:
      return "Access level unknown";
  }
}

/** One sentence under the badge. Pull-request write is called out separately from branch write. */
export function accessExplanation(p: GithubPermissionSet | null | undefined): string {
  const level = accessLevel(p);
  const prWrite = p?.pullRequests === "write";
  switch (level) {
    case "read_only":
      return prWrite
        ? "We can read your code. We can also open pull requests, but we cannot change your branches directly."
        : "We can read your code. We cannot change anything in your repositories.";
    case "can_write_branches":
      return "This installation is allowed to write to your branches. Phase 2 reads code only; change the permission on GitHub if you did not intend this.";
    case "no_code_access":
      return "This installation cannot read your code, so nothing can be pulled from it.";
    default:
      return "We could not read the permission level for this installation.";
  }
}

const FULL_SHA = /^[0-9a-f]{40}$/i;

export function isFullSha(value: string): boolean {
  return FULL_SHA.test(value);
}

/** Seven-character commit id for display. Anything that is not a full SHA is not shown as one. */
export function shortSha(sha: string | null | undefined, length = 7): string {
  if (!sha || !isFullSha(sha)) return "unknown";
  return sha.slice(0, length).toLowerCase();
}

/** "Pinned to 1a2b3c4 on main"; the branch part is dropped when unknown. */
export function pinnedLabel(sha: string | null | undefined, branch?: string | null): string {
  const base = `Pinned to ${shortSha(sha)}`;
  return branch ? `${base} on ${branch}` : base;
}

/** First line of a commit message, trimmed and cut to `max` characters with an ellipsis. */
export function commitSubject(message: string, max = 200): string {
  const first = (message.split(/\r?\n/, 1)[0] ?? "").trim();
  if (first.length <= max) return first;
  return `${first.slice(0, Math.max(0, max - 1))}…`;
}

// GitHub login and repository name rules are not verified here; these are
// deliberately lenient shapes that still reject slashes, spaces, '.' and '..'.
const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

/** Splits "owner/repo"; returns null for anything that is not exactly that shape. */
export function parseRepoFullName(fullName: string): { owner: string; repo: string } | null {
  const parts = fullName.split("/");
  if (parts.length !== 2) return null;
  const [owner, repo] = parts as [string, string];
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") return null;
  return { owner, repo };
}

/** Case-insensitive substring filter on the full name; an empty query keeps everything. */
export function filterRepos<T extends { fullName: string }>(repos: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [...repos];
  return repos.filter((r) => r.fullName.toLowerCase().includes(q));
}

/**
 * Accepts only https://github.com/... as an install destination, so a bad or
 * tampered API answer can never send the browser somewhere else.
 * (GitHub Enterprise Server hosts are not supported in this version.)
 */
export function isGithubInstallUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.hostname === "github.com" && u.username === "" && u.password === "";
  } catch {
    return false;
  }
}

/**
 * List endpoints may answer a bare array or an object wrapping it under `key`
 * (the contract does not fix which); both are accepted, anything else is empty.
 */
export function unwrapList<T>(res: unknown, key: string): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === "object") {
    const inner = (res as Record<string, unknown>)[key];
    if (Array.isArray(inner)) return inner as T[];
  }
  return [];
}
