"use client";

// React Query hooks for the Mode B page. Every path exists in apps/api/src/sandbox/sandbox.controller.ts (base /v1/sandbox):
//   GET  /sandbox/gate                 -> SandboxGateStatusDto   (audits.read; always readable)
//   GET  /sandbox/runs?projectId=      -> SandboxRunDto[]        (audits.read)
//   GET  /sandbox/runs/:id             -> SandboxRunDto          (audits.read)
//   POST /sandbox/opt-in | opt-out | g4-acknowledge  (owner only) -> reuse hooks from lib/remediation/api
// Starting a run (POST /sandbox/runs) is deliberately not offered here: see "API gaps" in docs/test-run/pages-sandbox-note.md.
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { SandboxRunDto } from "@audit/shared";
import { apiFetch } from "../api-client";

export const sandboxRunsKey = (projectId: string | null) => ["sandbox", "runs", projectId ?? "all"] as const;
export const sandboxRunKey = (id: string) => ["sandbox", "run", id] as const;

export function useSandboxRuns(projectId: string | null): UseQueryResult<SandboxRunDto[]> {
  return useQuery({
    queryKey: sandboxRunsKey(projectId),
    queryFn: ({ signal }) => apiFetch<SandboxRunDto[]>(`/sandbox/runs${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`, { signal }),
  });
}

export function useSandboxRun(id: string): UseQueryResult<SandboxRunDto> {
  return useQuery({
    queryKey: sandboxRunKey(id),
    queryFn: ({ signal }) => apiFetch<SandboxRunDto>(`/sandbox/runs/${encodeURIComponent(id)}`, { signal }),
  });
}
