"use client";

// Typed call for the audit compare endpoint (contract 6, owner api-compare-history).
// AuditCompareResponse lives in @audit/shared compare-api.ts; the integrator re-exports it from the
// shared index (see docs/integration/e2-web-history-projects.md).
import type { AuditCompareResponse } from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "./api-client";

export const auditCompareQueryKey = (base: string, head: string) => ["audit-compare", base, head] as const;

/** Both audits must belong to the caller's org and to the same project (the server enforces it). */
export function getAuditCompare(base: string, head: string, signal?: AbortSignal): Promise<AuditCompareResponse> {
  const qs = `?base=${encodeURIComponent(base)}&head=${encodeURIComponent(head)}`;
  return apiFetch<AuditCompareResponse>(`/audit-compare${qs}`, { signal });
}

/** Runs only when both ids are set (the page validates the pair before passing them in). */
export function useAuditCompare(base: string | null, head: string | null): UseQueryResult<AuditCompareResponse> {
  return useQuery({
    queryKey: auditCompareQueryKey(base ?? "", head ?? ""),
    queryFn: ({ signal }) => getAuditCompare(base as string, head as string, signal),
    enabled: !!base && !!head,
  });
}
