"use client";

import type { MeResponse } from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { getMe } from "./auth-api";

export const ME_QUERY_KEY = ["me"] as const;

/**
 * Current user/org/role from GET /me (TanStack Query cache is the session
 * context; Providers supplies the QueryClient). A 401 surfaces as an ApiError
 * in `error`; callers decide whether to redirect to /login.
 */
export function useMe(): UseQueryResult<MeResponse> {
  return useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: ({ signal }) => getMe(signal),
  });
}
