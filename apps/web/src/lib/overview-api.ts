"use client";

// Typed calls for contract 4 (Workstream B). The response types live in
// @audit/shared overview-api.ts, which the integrator re-exports from the
// shared index (see docs/integration/b4-web-overview-coverage.md).
import type { CoverageResponse, OverviewResponse, ProjectOverviewDto, ScoreSummaryDto } from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "./api-client";

export const OVERVIEW_QUERY_KEY = ["overview"] as const;
export const auditCoverageQueryKey = (auditId: string) => ["audits", auditId, "coverage"] as const;
export const auditScoresQueryKey = (auditId: string) => ["audits", auditId, "scores"] as const;
export const projectOverviewQueryKey = (projectId: string) => ["projects", projectId, "overview"] as const;

export function getOverview(signal?: AbortSignal): Promise<OverviewResponse> {
  return apiFetch<OverviewResponse>("/overview", { signal });
}

export function getAuditCoverage(auditId: string, signal?: AbortSignal): Promise<CoverageResponse> {
  return apiFetch<CoverageResponse>(`/audits/${encodeURIComponent(auditId)}/coverage`, { signal });
}

export function getAuditScores(auditId: string, signal?: AbortSignal): Promise<ScoreSummaryDto> {
  return apiFetch<ScoreSummaryDto>(`/audits/${encodeURIComponent(auditId)}/scores`, { signal });
}

export function getProjectOverview(projectId: string, signal?: AbortSignal): Promise<ProjectOverviewDto> {
  return apiFetch<ProjectOverviewDto>(`/projects/${encodeURIComponent(projectId)}/overview`, { signal });
}

/** Re-checks every 15 s so a running audit's tile moves without a manual reload. */
export function useOverview(): UseQueryResult<OverviewResponse> {
  return useQuery({
    queryKey: OVERVIEW_QUERY_KEY,
    queryFn: ({ signal }) => getOverview(signal),
    refetchInterval: 15_000,
  });
}

export function useAuditCoverage(auditId: string | null): UseQueryResult<CoverageResponse> {
  return useQuery({
    queryKey: auditCoverageQueryKey(auditId ?? ""),
    queryFn: ({ signal }) => getAuditCoverage(auditId as string, signal),
    enabled: !!auditId,
  });
}

export function useAuditScores(auditId: string | null): UseQueryResult<ScoreSummaryDto> {
  return useQuery({
    queryKey: auditScoresQueryKey(auditId ?? ""),
    queryFn: ({ signal }) => getAuditScores(auditId as string, signal),
    enabled: !!auditId,
  });
}

export function useProjectOverview(projectId: string): UseQueryResult<ProjectOverviewDto> {
  return useQuery({
    queryKey: projectOverviewQueryKey(projectId),
    queryFn: ({ signal }) => getProjectOverview(projectId, signal),
    enabled: projectId.length > 0,
  });
}
