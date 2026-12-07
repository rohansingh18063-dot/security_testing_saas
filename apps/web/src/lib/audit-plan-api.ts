"use client";

import type {
  AuditCreateRequest,
  AuditDto,
  AuditPlan,
  AuditPlanRequest,
  DetectionResponse,
} from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "./api-client";
import { ensureCsrf } from "./auth-api";

/** How often to re-check while stack detection has not reported yet. */
const DETECTION_POLL_MS = 3000;

export const detectionQueryKey = (projectId: string) => ["projects", projectId, "detection"] as const;

/** Preview of what an audit would run. The server computes it; nothing is stored. */
export async function planAudit(req: AuditPlanRequest, signal?: AbortSignal): Promise<AuditPlan> {
  await ensureCsrf();
  return apiFetch<AuditPlan>("/audits/plan", { method: "POST", body: req, signal });
}

/** Creates the audit. The server recomputes the plan; we never send one. */
export async function createAudit(req: AuditCreateRequest): Promise<AuditDto> {
  await ensureCsrf();
  return apiFetch<AuditDto>("/audits", { method: "POST", body: req });
}

export function getDetection(projectId: string, signal?: AbortSignal): Promise<DetectionResponse> {
  return apiFetch<DetectionResponse>(`/projects/${encodeURIComponent(projectId)}/detection`, { signal });
}

/** Detected stack for a project; polls every 3 s only while the result is still pending (null). */
export function useDetection(projectId: string | null): UseQueryResult<DetectionResponse> {
  return useQuery({
    queryKey: detectionQueryKey(projectId ?? ""),
    queryFn: ({ signal }) => getDetection(projectId as string, signal),
    enabled: !!projectId,
    refetchInterval: (query) => (query.state.data && query.state.data.detection === null ? DETECTION_POLL_MS : false),
  });
}
