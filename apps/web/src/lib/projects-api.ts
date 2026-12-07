"use client";

import { ProjectCreateRequestSchema, type ProjectDto, type UploadDto } from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "./api-client";
import { ensureCsrf } from "./auth-api";
import { isInProgress } from "@/components/projects/format";

// Declared locally so this file depends only on the contract's schema export.
export interface ProjectCreateRequest {
  name: string;
  description?: string;
}
export interface ProjectListResponse {
  projects: ProjectDto[];
}

/** How often to re-check while the server is still validating a ZIP. */
const POLL_MS = 3000;

export const PROJECTS_QUERY_KEY = ["projects"] as const;
export const projectQueryKey = (id: string) => ["projects", id] as const;
export const uploadsQueryKey = (id: string) => ["projects", id, "uploads"] as const;

export function listProjects(signal?: AbortSignal): Promise<ProjectListResponse> {
  return apiFetch<ProjectListResponse>("/projects", { signal });
}

export async function createProject(input: ProjectCreateRequest): Promise<ProjectDto> {
  await ensureCsrf();
  return apiFetch<ProjectDto>("/projects", { method: "POST", body: input });
}

export function getProject(id: string, signal?: AbortSignal): Promise<ProjectDto> {
  return apiFetch<ProjectDto>(`/projects/${encodeURIComponent(id)}`, { signal });
}

export function listUploads(projectId: string, signal?: AbortSignal): Promise<{ uploads: UploadDto[] }> {
  return apiFetch<{ uploads: UploadDto[] }>(`/projects/${encodeURIComponent(projectId)}/uploads`, { signal });
}

/** Client-side validation with the same schema the API uses. */
export { ProjectCreateRequestSchema };

/** Projects list; polls only while some project's latest upload is still being processed. */
export function useProjects(): UseQueryResult<ProjectListResponse> {
  return useQuery({
    queryKey: PROJECTS_QUERY_KEY,
    queryFn: ({ signal }) => listProjects(signal),
    refetchInterval: (query) =>
      query.state.data?.projects.some((p) => isInProgress(p.latestUpload?.status)) ? POLL_MS : false,
  });
}

/** One project; polls only while its latest upload is 'uploaded' or 'validating'. */
export function useProject(id: string): UseQueryResult<ProjectDto> {
  return useQuery({
    queryKey: projectQueryKey(id),
    queryFn: ({ signal }) => getProject(id, signal),
    enabled: id.length > 0,
    refetchInterval: (query) => (isInProgress(query.state.data?.latestUpload?.status) ? POLL_MS : false),
  });
}

/** Upload history (newest first); same polling rule on its newest entry. */
export function useUploads(projectId: string): UseQueryResult<{ uploads: UploadDto[] }> {
  return useQuery({
    queryKey: uploadsQueryKey(projectId),
    queryFn: ({ signal }) => listUploads(projectId, signal),
    enabled: projectId.length > 0,
    refetchInterval: (query) =>
      query.state.data?.uploads.some((u) => isInProgress(u.status)) ? POLL_MS : false,
  });
}
