"use client";

import type { ProjectDto } from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "./api-client";
import { ensureCsrf } from "./auth-api";
import { queryRetry } from "./feature-off";
import { unwrapList } from "@/components/github/helpers";

// Wire types follow FIXED CONTRACT 3 (packages/shared/src/github-api.ts, workstream A).
// They are declared locally so this file builds before the shared barrel exports
// them; the integrator may replace them with imports from "@audit/shared".
export interface GithubInstallationDto {
  id: string;
  accountLogin: string;
  accountType: "User" | "Organization";
  repositorySelection: "all" | "selected";
  permissions: {
    contents: "read" | "write" | "none";
    metadata: "read" | "none";
    pullRequests: "read" | "write" | "none";
  };
  createdAt: string;
}
export interface GithubRepoDto {
  id: string;
  fullName: string;
  defaultBranch: string;
  private: boolean;
  installationId: string;
}
export interface GithubBranchDto {
  name: string;
  sha: string;
}
export interface GithubCommitDto {
  sha: string;
  message: string;
  authoredAt: string;
}
export interface ProjectFromGithubRequest {
  installationId: string;
  repoId: string;
  branch: string;
}
export interface SyncRequest {
  branch?: string;
  /** 40 hex characters. */
  commitSha?: string;
}

const ROOT = "/github";
const q = encodeURIComponent;

export const githubInstallationsKey = ["github", "installations"] as const;
export const githubReposKey = (installationId: string) => ["github", "repos", installationId] as const;
export const githubBranchesKey = (installationId: string, repoId: string) =>
  ["github", "branches", installationId, repoId] as const;
export const githubCommitsKey = (installationId: string, repoId: string, branch: string) =>
  ["github", "commits", installationId, repoId, branch] as const;

/** The API answers { url } with a signed, expiring state value bound to this user and org. */
export async function getInstallUrl(): Promise<string> {
  const res = await apiFetch<{ url?: unknown }>(`${ROOT}/install-url`);
  if (typeof res?.url !== "string") throw new Error("The server did not return an install link.");
  return res.url;
}

export async function listInstallations(signal?: AbortSignal): Promise<GithubInstallationDto[]> {
  return unwrapList<GithubInstallationDto>(await apiFetch<unknown>(`${ROOT}/installations`, { signal }), "installations");
}

/** Unlinks locally (owner only). It does not uninstall the app on GitHub. */
export async function unlinkInstallation(id: string): Promise<void> {
  await ensureCsrf();
  await apiFetch<void>(`${ROOT}/installations/${q(id)}`, { method: "DELETE" });
}

export async function listRepos(installationId: string, signal?: AbortSignal): Promise<GithubRepoDto[]> {
  return unwrapList<GithubRepoDto>(
    await apiFetch<unknown>(`${ROOT}/repos?installationId=${q(installationId)}`, { signal }),
    "repos",
  );
}

export async function listBranches(
  installationId: string,
  repoId: string,
  signal?: AbortSignal,
): Promise<GithubBranchDto[]> {
  return unwrapList<GithubBranchDto>(
    await apiFetch<unknown>(`${ROOT}/repos/${q(repoId)}/branches?installationId=${q(installationId)}`, { signal }),
    "branches",
  );
}

/** Newest first is ASSUMED (GitHub's default order); the picker uses element 0 as "latest". */
export async function listCommits(
  installationId: string,
  repoId: string,
  branch: string,
  signal?: AbortSignal,
): Promise<GithubCommitDto[]> {
  return unwrapList<GithubCommitDto>(
    await apiFetch<unknown>(
      `${ROOT}/repos/${q(repoId)}/commits?installationId=${q(installationId)}&branch=${q(branch)}`,
      { signal },
    ),
    "commits",
  );
}

export async function createProjectFromGithub(input: ProjectFromGithubRequest): Promise<ProjectDto> {
  await ensureCsrf();
  return apiFetch<ProjectDto>("/projects/from-github", { method: "POST", body: input });
}

/**
 * Resolves a branch to a commit and queues the download. Passing commitSha pins
 * exactly the commit the user was shown. The response body is not specified by
 * the contract, so it is ignored; callers refetch the project instead.
 */
export async function syncProject(projectId: string, input: SyncRequest = {}): Promise<void> {
  await ensureCsrf();
  await apiFetch<unknown>(`/projects/${q(projectId)}/sync`, { method: "POST", body: input });
}

/**
 * ASSUMPTION: the contract creates projects.auto_sync but names no endpoint to
 * change it. PATCH /v1/projects/:id/auto-sync { enabled } is proposed in
 * integration/a6-web-github.md; change this one function if the API differs.
 */
export async function setAutoSync(projectId: string, enabled: boolean): Promise<void> {
  await ensureCsrf();
  await apiFetch<unknown>(`/projects/${q(projectId)}/auto-sync`, { method: "PATCH", body: { enabled } });
}

export function useInstallations(): UseQueryResult<GithubInstallationDto[]> {
  // 503 github_not_configured is a normal "off" state: no retry and no refetch on every mount (see lib/feature-off.ts).
  return useQuery<GithubInstallationDto[], Error>({ queryKey: githubInstallationsKey, queryFn: ({ signal }) => listInstallations(signal), retry: queryRetry, retryOnMount: false });
}

export function useRepos(installationId: string | null): UseQueryResult<GithubRepoDto[]> {
  return useQuery({
    queryKey: githubReposKey(installationId ?? ""),
    queryFn: ({ signal }) => listRepos(installationId as string, signal),
    enabled: installationId !== null,
    retry: false,
  });
}

export function useBranches(installationId: string | null, repoId: string | null): UseQueryResult<GithubBranchDto[]> {
  return useQuery({
    queryKey: githubBranchesKey(installationId ?? "", repoId ?? ""),
    queryFn: ({ signal }) => listBranches(installationId as string, repoId as string, signal),
    enabled: installationId !== null && repoId !== null,
    retry: false,
  });
}

export function useCommits(
  installationId: string | null,
  repoId: string | null,
  branch: string | null,
): UseQueryResult<GithubCommitDto[]> {
  return useQuery({
    queryKey: githubCommitsKey(installationId ?? "", repoId ?? "", branch ?? ""),
    queryFn: ({ signal }) => listCommits(installationId as string, repoId as string, branch as string, signal),
    enabled: installationId !== null && repoId !== null && branch !== null,
    retry: false,
    staleTime: 0, // the pin must reflect the newest commit at the moment of choosing
  });
}
