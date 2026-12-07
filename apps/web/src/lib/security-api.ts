"use client";

import type {
  DependenciesListResponse,
  FindingsListResponse,
  SecurityDependenciesResponse,
  SecuritySecretsResponse,
} from "@audit/shared";
import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, apiFetch } from "./api-client";

export const SECURITY_QUERY_KEY = ["security"] as const;
export const securitySecretsQueryKey = (projectId?: string | null) =>
  ["security", "secrets", projectId ?? "all"] as const;
export const auditFindingsQueryKey = (auditId: string, moduleId?: string) =>
  ["audits", auditId, "findings", moduleId ?? "all"] as const;

/**
 * Secrets results per project (latest finished audit that ran the Secrets module).
 * Finding evidence arrives already masked; the UI still re-checks it (MaskedValue).
 */
export function getSecuritySecrets(projectId?: string, signal?: AbortSignal): Promise<SecuritySecretsResponse> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return apiFetch<SecuritySecretsResponse>(`/security/secrets${qs}`, { signal });
}

/** Findings of one audit, optionally for one module. */
export function getAuditFindings(auditId: string, moduleId?: string, signal?: AbortSignal): Promise<FindingsListResponse> {
  const qs = moduleId ? `?moduleId=${encodeURIComponent(moduleId)}` : "";
  return apiFetch<FindingsListResponse>(`/audits/${encodeURIComponent(auditId)}/findings${qs}`, { signal });
}

/** Pass null/undefined for "all projects" (hub); `enabled` lets a page wait for its project list. */
export function useSecuritySecrets(projectId?: string | null, enabled = true): UseQueryResult<SecuritySecretsResponse> {
  return useQuery({
    queryKey: securitySecretsQueryKey(projectId),
    queryFn: ({ signal }) => getSecuritySecrets(projectId ?? undefined, signal),
    enabled,
  });
}

export const securityDependenciesQueryKey = (projectId?: string | null) =>
  ["security", "dependencies", projectId ?? "all"] as const;
export const auditDependenciesQueryKey = (auditId: string, limit: number, offset: number, q: string) =>
  ["audits", auditId, "dependencies", limit, offset, q] as const;

/** Dependencies results per project (latest finished audit that ran module 05). */
export function getSecurityDependencies(projectId?: string, signal?: AbortSignal): Promise<SecurityDependenciesResponse> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return apiFetch<SecurityDependenciesResponse>(`/security/dependencies${qs}`, { signal });
}

export interface AuditDependenciesParams {
  limit?: number;
  offset?: number;
  /** Case-insensitive name filter; escaping is done by the API. */
  q?: string;
}

/** Package inventory of one audit, paged. */
export function getAuditDependencies(
  auditId: string,
  params: AuditDependenciesParams = {},
  signal?: AbortSignal,
): Promise<DependenciesListResponse> {
  const sp = new URLSearchParams();
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  if (params.offset !== undefined) sp.set("offset", String(params.offset));
  if (params.q) sp.set("q", params.q);
  const qs = sp.toString();
  return apiFetch<DependenciesListResponse>(`/audits/${encodeURIComponent(auditId)}/dependencies${qs ? `?${qs}` : ""}`, { signal });
}

/**
 * Downloads the SBOM through the authenticated endpoint (session cookie), then
 * saves it with a programmatic download. The file name is fixed here, never taken
 * from the response.
 */
export async function downloadSbom(auditId: string): Promise<void> {
  const base = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";
  const res = await fetch(`${base}/audits/${encodeURIComponent(auditId)}/sbom`, { credentials: "include" });
  if (!res.ok) {
    let code = "unknown_error";
    let message = res.statusText || "Download failed";
    let requestId = res.headers.get("x-request-id") ?? undefined;
    try {
      const data = (await res.json()) as { error?: { code?: unknown; message?: unknown; request_id?: unknown } };
      if (typeof data.error?.code === "string") code = data.error.code;
      if (typeof data.error?.message === "string") message = data.error.message;
      if (typeof data.error?.request_id === "string") requestId = data.error.request_id;
    } catch {
      // Non-JSON error body: keep the defaults.
    }
    throw new ApiError(res.status, code, message, requestId);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = `sbom-${auditId}.cdx.json`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    // Revoke on the next tick so the browser has started the download.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function useSecurityDependencies(projectId?: string | null, enabled = true): UseQueryResult<SecurityDependenciesResponse> {
  return useQuery({
    queryKey: securityDependenciesQueryKey(projectId),
    queryFn: ({ signal }) => getSecurityDependencies(projectId ?? undefined, signal),
    enabled,
  });
}

export function useAuditDependencies(
  auditId: string | null,
  params: Required<AuditDependenciesParams>,
): UseQueryResult<DependenciesListResponse> {
  return useQuery({
    queryKey: auditDependenciesQueryKey(auditId ?? "", params.limit, params.offset, params.q),
    queryFn: ({ signal }) => getAuditDependencies(auditId as string, params, signal),
    enabled: !!auditId,
    placeholderData: keepPreviousData, // keeps the table steady while paging or searching
  });
}

export function useAuditFindings(auditId: string | null, moduleId?: string): UseQueryResult<FindingsListResponse> {
  return useQuery({
    queryKey: auditFindingsQueryKey(auditId ?? "", moduleId),
    queryFn: ({ signal }) => getAuditFindings(auditId as string, moduleId, signal),
    enabled: !!auditId,
  });
}
