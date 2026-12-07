"use client";

import type { FindingListResponse, T2ModuleScopeResponse } from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "../api-client";

export const t2ScopeQueryKey = (moduleId: string, projectId?: string | null) =>
  ["security-t2", "scope", moduleId, projectId ?? "all"] as const;
export const t2FindingsQueryKey = (moduleId: string, projectId?: string | null) =>
  ["security-t2", "findings", moduleId, projectId ?? "all"] as const;

/** GET /v1/security/t2/:moduleId (scope, derived checks, AI hints, test inventory for module 12). */
export function getT2Scope(moduleId: string, projectId?: string, signal?: AbortSignal): Promise<T2ModuleScopeResponse> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return apiFetch<T2ModuleScopeResponse>(`/security/t2/${encodeURIComponent(moduleId)}${qs}`, { signal });
}

/** GET /v1/findings limited to one module and project (existing findings list endpoint). */
export function getT2Findings(moduleId: string, projectId: string, signal?: AbortSignal): Promise<FindingListResponse> {
  const sp = new URLSearchParams({ moduleId, projectId, limit: "100" });
  return apiFetch<FindingListResponse>(`/findings?${sp.toString()}`, { signal });
}

export function useT2Scope(moduleId: string, projectId: string | null, enabled = true): UseQueryResult<T2ModuleScopeResponse> {
  return useQuery({
    queryKey: t2ScopeQueryKey(moduleId, projectId),
    queryFn: ({ signal }) => getT2Scope(moduleId, projectId ?? undefined, signal),
    enabled,
  });
}

export function useT2Findings(moduleId: string, projectId: string | null, enabled = true): UseQueryResult<FindingListResponse> {
  return useQuery({
    queryKey: t2FindingsQueryKey(moduleId, projectId),
    queryFn: ({ signal }) => getT2Findings(moduleId, projectId as string, signal),
    enabled: enabled && projectId !== null,
  });
}
