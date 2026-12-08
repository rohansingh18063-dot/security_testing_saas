"use client";

// GET /v1/accuracy/summary (any signed-in user). Read-only.
import type { AccuracySummaryDto } from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";

export const ACCURACY_QUERY_KEY = ["accuracy", "summary"] as const;

export function getAccuracySummary(signal?: AbortSignal): Promise<AccuracySummaryDto> {
  return apiFetch<AccuracySummaryDto>("/accuracy/summary", { signal });
}

export function useAccuracySummary(): UseQueryResult<AccuracySummaryDto> {
  return useQuery({ queryKey: ACCURACY_QUERY_KEY, queryFn: ({ signal }) => getAccuracySummary(signal), staleTime: 60_000 });
}
