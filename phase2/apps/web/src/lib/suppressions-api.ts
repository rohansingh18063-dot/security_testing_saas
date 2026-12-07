"use client";

// Typed calls for suppressions, the findings baseline, standards views and snapshot diff
// (contract 6, API owner d3). Endpoints:
//   GET/POST /v1/suppressions, DELETE /v1/suppressions/:id, POST /v1/findings-baseline,
//   GET /v1/security/standards?standard=&projectId=, GET /v1/projects/:id/snapshot-diff?base=&head=
//
// ASSUMED response and request shapes (the contract fixes the DTOs, not the envelopes). They are
// declared locally so this file is the ONLY place to change if d3 differs:
//   GET  /suppressions?projectId=  -> { suppressions: SuppressionDto[] }
//   POST /suppressions             -> SuppressionDto (body: SuppressionCreateBody, see helpers.ts)
//   DELETE /suppressions/:id       -> 204 (ends it now: expires_at moves to now; rows are never deleted)
//   POST /findings-baseline        -> { applied: number }
//   GET  /security/standards       -> StandardsResponse below
//   GET  /projects/:id/snapshot-diff -> SnapshotDiffResponse (helpers.ts)

import type { SuppressionDto } from "@audit/shared";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "./api-client";
import { ensureCsrf } from "./auth-api";
import {
  standardsQuery,
  type BaselineBody,
  type SnapshotDiffResponse,
  type StandardKey,
  type StandardsCategory,
  type SuppressionCreateBody,
} from "@/components/suppressions/helpers";

export interface SuppressionListResponse {
  suppressions: SuppressionDto[];
}

export interface StandardsResponse {
  standard: string;
  projectId: string | null;
  /** When the audits behind this view finished; null when no finished audit exists yet. */
  asOf: string | null;
  categories: StandardsCategory[];
  /** Server-side disclaimer; the page ALSO shows its own fixed text. */
  disclaimer: string;
}

export const SUPPRESSIONS_QUERY_KEY = ["suppressions"] as const;
export const suppressionsQueryKey = (projectId: string | null) => ["suppressions", projectId ?? "all"] as const;
export const standardsQueryKey = (standard: StandardKey, projectId: string | null) => ["standards", standard, projectId ?? "all"] as const;
export const snapshotDiffQueryKey = (projectId: string, base: string | null, head: string) => ["snapshot-diff", projectId, base ?? "previous", head] as const;

export function listSuppressions(projectId: string | null, signal?: AbortSignal): Promise<SuppressionListResponse> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return apiFetch<SuppressionListResponse>(`/suppressions${qs}`, { signal });
}

export async function createSuppression(body: SuppressionCreateBody): Promise<SuppressionDto> {
  await ensureCsrf();
  return apiFetch<SuppressionDto>("/suppressions", { method: "POST", body });
}

/** "Delete" ends the suppression now; the row stays as history (no DELETE grant in the database). */
export async function endSuppression(id: string): Promise<void> {
  await ensureCsrf();
  await apiFetch<unknown>(`/suppressions/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function createBaseline(body: BaselineBody): Promise<{ applied: number }> {
  await ensureCsrf();
  return apiFetch<{ applied: number }>("/findings-baseline", { method: "POST", body });
}

export function getStandards(standard: StandardKey, projectId: string | null, signal?: AbortSignal): Promise<StandardsResponse> {
  return apiFetch<StandardsResponse>(`/security/standards?${standardsQuery(standard, projectId)}`, { signal });
}

/**
 * `base` omitted means "the upload before head" (ASSUMPTION for d3: the project DTO does not carry
 * the previous snapshot id, so the API resolves it).
 */
export function getSnapshotDiff(projectId: string, base: string | null, head: string, signal?: AbortSignal): Promise<SnapshotDiffResponse> {
  const p = new URLSearchParams({ head });
  if (base) p.set("base", base);
  return apiFetch<SnapshotDiffResponse>(`/projects/${encodeURIComponent(projectId)}/snapshot-diff?${p.toString()}`, { signal });
}

export function useSuppressions(projectId: string | null, enabled = true): UseQueryResult<SuppressionListResponse> {
  return useQuery({
    queryKey: suppressionsQueryKey(projectId),
    queryFn: ({ signal }) => listSuppressions(projectId, signal),
    enabled,
  });
}

export function useStandards(standard: StandardKey, projectId: string | null, enabled = true): UseQueryResult<StandardsResponse> {
  return useQuery({
    queryKey: standardsQueryKey(standard, projectId),
    queryFn: ({ signal }) => getStandards(standard, projectId, signal),
    enabled,
  });
}

export function useSnapshotDiff(projectId: string, base: string | null, head: string | null): UseQueryResult<SnapshotDiffResponse> {
  return useQuery({
    queryKey: snapshotDiffQueryKey(projectId, base, head ?? ""),
    queryFn: ({ signal }) => getSnapshotDiff(projectId, base, head!, signal),
    enabled: head !== null,
  });
}

/** Create / end mutations refresh the suppression list AND the findings lists (statuses may change at the next audit). */
export function useCreateSuppression() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createSuppression,
    onSuccess: () => qc.invalidateQueries({ queryKey: SUPPRESSIONS_QUERY_KEY }),
  });
}

export function useEndSuppression() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: endSuppression,
    onSuccess: () => qc.invalidateQueries({ queryKey: SUPPRESSIONS_QUERY_KEY }),
  });
}

/** The baseline changes finding statuses and the standards counts, so refresh those too. */
export function useCreateBaseline() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createBaseline,
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ["findings"] }), qc.invalidateQueries({ queryKey: ["standards"] })]);
    },
  });
}
