"use client";

// Data access for the Architecture Explorer and Code quality pages (Phase 2, modules 10 and 09).
// Endpoints: GET /v1/audits/:id/architecture?diagram=, GET /v1/audits/:id/quality (owner b5),
// GET /v1/audits (existing), GET /v1/audits/:id/coverage (existing, five-state check outcomes).

import type {
  ArchitectureDiagramKind,
  ArchitectureGraphDto,
  AuditSummaryDto,
  CodeQualityDto,
  CoverageResponse,
} from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { pickLatestTerminalAudit } from "@/components/architecture/architecture-view";
import { apiFetch } from "./api-client";
import { listAudits } from "./audits-api";

export const latestAuditKey = (projectId: string) => ["architecture", "latest-audit", projectId] as const;
export const coverageKey = (auditId: string) => ["architecture", "coverage", auditId] as const;
export const graphKey = (auditId: string, diagram: ArchitectureDiagramKind) =>
  ["architecture", "graph", auditId, diagram] as const;
export const qualityKey = (auditId: string) => ["quality", auditId] as const;

export function getAuditCoverage(auditId: string, signal?: AbortSignal): Promise<CoverageResponse> {
  return apiFetch<CoverageResponse>(`/audits/${encodeURIComponent(auditId)}/coverage`, { signal });
}

export function getArchitectureGraph(
  auditId: string,
  diagram: ArchitectureDiagramKind,
  signal?: AbortSignal,
): Promise<ArchitectureGraphDto> {
  return apiFetch<ArchitectureGraphDto>(
    `/audits/${encodeURIComponent(auditId)}/architecture?diagram=${encodeURIComponent(diagram)}`,
    { signal },
  );
}

export function getCodeQuality(auditId: string, signal?: AbortSignal): Promise<CodeQualityDto> {
  return apiFetch<CodeQualityDto>(`/audits/${encodeURIComponent(auditId)}/quality`, { signal });
}

/** Latest finished audit of a project, or null when it has none (a null result is a real answer, not an error). */
export function useLatestAudit(projectId: string): UseQueryResult<AuditSummaryDto | null> {
  return useQuery({
    queryKey: latestAuditKey(projectId),
    queryFn: async ({ signal }) => {
      const res = await listAudits(projectId, signal);
      return pickLatestTerminalAudit(res.audits) ?? null;
    },
    enabled: projectId !== "",
  });
}

export function useAuditCoverage(auditId: string): UseQueryResult<CoverageResponse> {
  return useQuery({
    queryKey: coverageKey(auditId),
    queryFn: ({ signal }) => getAuditCoverage(auditId, signal),
    enabled: auditId !== "",
  });
}

/** Only enable once the architecture check is known to have passed; otherwise there is nothing real to fetch. */
export function useArchitectureGraph(
  auditId: string,
  diagram: ArchitectureDiagramKind,
  enabled: boolean,
): UseQueryResult<ArchitectureGraphDto> {
  return useQuery({
    queryKey: graphKey(auditId, diagram),
    queryFn: ({ signal }) => getArchitectureGraph(auditId, diagram, signal),
    enabled: enabled && auditId !== "",
    retry: false,
  });
}

export function useCodeQuality(auditId: string, enabled: boolean): UseQueryResult<CodeQualityDto> {
  return useQuery({
    queryKey: qualityKey(auditId),
    queryFn: ({ signal }) => getCodeQuality(auditId, signal),
    enabled: enabled && auditId !== "",
    retry: false,
  });
}
