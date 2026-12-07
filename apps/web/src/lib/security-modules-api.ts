"use client";

import type { SecurityModuleResponse } from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "./api-client";

export const securityModuleQueryKey = (kind: "appsec" | "infrastructure", projectId?: string | null) =>
  ["security", kind, projectId ?? "all"] as const;

/** AppSec (module 01) results per project: latest finished audit that ran the module. */
export function getSecurityAppsec(projectId?: string, signal?: AbortSignal): Promise<SecurityModuleResponse> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return apiFetch<SecurityModuleResponse>(`/security/appsec${qs}`, { signal });
}

/** Infrastructure (module 13) results per project. */
export function getSecurityInfrastructure(projectId?: string, signal?: AbortSignal): Promise<SecurityModuleResponse> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return apiFetch<SecurityModuleResponse>(`/security/infrastructure${qs}`, { signal });
}

/** Pass null/undefined for "all projects"; `enabled` lets a page wait for its project list. */
export function useSecurityAppsec(projectId?: string | null, enabled = true): UseQueryResult<SecurityModuleResponse> {
  return useQuery({
    queryKey: securityModuleQueryKey("appsec", projectId),
    queryFn: ({ signal }) => getSecurityAppsec(projectId ?? undefined, signal),
    enabled,
  });
}

export function useSecurityInfrastructure(projectId?: string | null, enabled = true): UseQueryResult<SecurityModuleResponse> {
  return useQuery({
    queryKey: securityModuleQueryKey("infrastructure", projectId),
    queryFn: ({ signal }) => getSecurityInfrastructure(projectId ?? undefined, signal),
    enabled,
  });
}
