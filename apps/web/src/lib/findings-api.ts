"use client";

// Typed calls for the Findings engine (contract: GET /v1/findings, /v1/findings/:id,
// POST /v1/findings/:id/actions/:action, POST /v1/findings/bulk-acknowledge, GET /v1/findings/export.csv).
// Types come from @audit/shared (findings-engine-api.ts, re-exported by the integrator).

import type { FindingDetailDto, FindingListResponse } from "@audit/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, apiFetch } from "./api-client";
import { ensureCsrf } from "./auth-api";
import { buildExportQuery, buildFindingsQuery, type FindingFilters } from "@/components/findings/filters";
import type { FindingActionKey } from "@/components/findings/detail";

export const FINDINGS_QUERY_KEY = ["findings"] as const;
export const findingsListQueryKey = (query: string) => ["findings", "list", query] as const;
export const findingDetailQueryKey = (id: string) => ["findings", "detail", id] as const;

export function listFindings(query: string, signal?: AbortSignal): Promise<FindingListResponse> {
  return apiFetch<FindingListResponse>(`/findings${query ? `?${query}` : ""}`, { signal });
}

export function getFinding(id: string, signal?: AbortSignal): Promise<FindingDetailDto> {
  return apiFetch<FindingDetailDto>(`/findings/${encodeURIComponent(id)}`, { signal });
}

export interface FindingActionInput {
  justification?: string;
  /** ISO timestamp; only meaningful for accept_risk. */
  expiresAt?: string;
}

export async function runFindingAction(id: string, action: FindingActionKey, input: FindingActionInput = {}): Promise<void> {
  await ensureCsrf();
  const body: FindingActionInput = {};
  if (input.justification !== undefined) body.justification = input.justification.trim();
  if (input.expiresAt) body.expiresAt = input.expiresAt;
  await apiFetch<unknown>(`/findings/${encodeURIComponent(id)}/actions/${encodeURIComponent(action)}`, {
    method: "POST",
    body,
  });
}

export async function bulkAcknowledge(ids: readonly string[]): Promise<void> {
  await ensureCsrf();
  await apiFetch<unknown>("/findings/bulk-acknowledge", { method: "POST", body: { ids } });
}

/** Downloads the CSV through the session cookie; the file name is fixed here, never taken from the response. */
export async function downloadFindingsCsv(filters: FindingFilters): Promise<void> {
  const base = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";
  const qs = buildExportQuery(filters);
  const res = await fetch(`${base}/findings/export.csv${qs ? `?${qs}` : ""}`, { credentials: "include" });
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
    a.download = "findings.csv";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function useFindings(filters: FindingFilters, offset: number): UseQueryResult<FindingListResponse> {
  const query = buildFindingsQuery(filters, { offset });
  return useQuery({
    queryKey: findingsListQueryKey(query),
    queryFn: ({ signal }) => listFindings(query, signal),
    placeholderData: keepPreviousData, // keeps the table steady while filtering or paging
  });
}

export function useFinding(id: string): UseQueryResult<FindingDetailDto> {
  return useQuery({
    queryKey: findingDetailQueryKey(id),
    queryFn: ({ signal }) => getFinding(id, signal),
    enabled: id.length > 0,
  });
}

/** Action mutation; refreshes the detail page and every list afterwards. */
export function useFindingAction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { action: FindingActionKey; input?: FindingActionInput }) => runFindingAction(id, v.action, v.input),
    onSuccess: () => qc.invalidateQueries({ queryKey: FINDINGS_QUERY_KEY }),
  });
}

export function useBulkAcknowledge() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: readonly string[]) => bulkAcknowledge(ids),
    onSuccess: () => qc.invalidateQueries({ queryKey: FINDINGS_QUERY_KEY }),
  });
}
