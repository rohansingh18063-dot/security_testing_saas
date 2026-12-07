"use client";

// Client for the staged 5a controller (apps/api/src/live-targets/live-targets.controller.ts, prefix `live`) and the staged
// 5b controller (apps/api/src/live-results/live-results.controller.ts, prefix `live-results`). Paths are relative to /v1.
// Session cookie + CSRF like every other page API. Final endpoint list (nothing else is called from the web):
//   GET  live/settings                      -> LiveSettingsDto
//   PUT  live/settings/opt-in               LiveOptInRequest -> 204   (503 live_scan_disabled while the platform flag is off)
//   PUT  live/settings/kill-switch          OrgKillSwitchRequest -> { killedLeases }   (any member may stop; only an owner may resume)
//   GET  live/targets                       -> LiveTargetDto[]   (bare array, wrapped to { targets } here)
//   POST live/targets                       CreateLiveTargetRequest -> { target, challenge }   (owner; 503 while flag off)
//   GET  live/targets/:id/challenge         -> LiveChallengeDto
//   POST live/targets/:id/verify            VerifyLiveTargetRequest -> { verified, outcome }   (owner; 503 while flag off)
//   POST live/targets/:id/revoke            -> 204   (owner)
//   PUT  live/targets/:id/caps              UpdateLiveCapsRequest -> 204   (owner)
//   GET  live/audit                         -> LiveAuditEntryDto[]   (bare array, wrapped to { entries } here)
//   GET  live-results/audits/:auditId       -> LiveResultsResponse { featureEnabled, auditId, runs[] }
//   PUT  live-results/audits/:auditId/target  SetAuditTargetRequest { targetId } -> { ok: true }   (first choice stands)
// Plus one existing Phase 1 route for the audit picker: GET audits?projectId= (lib/audits-api.ts, unchanged).
// No request body ever carries a secret; ownership tokens are challenges, not credentials.

import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import type {
  AuditListResponse,
  CreateLiveTargetRequest,
  LiveOptInRequest,
  OrgKillSwitchRequest,
  SetAuditTargetRequest,
  UpdateLiveCapsRequest,
  VerifyLiveTargetRequest,
} from "@audit/shared";
import { apiFetch } from "../api-client";
import { listAudits } from "../audits-api";
import { ensureCsrf } from "../auth-api";
import type {
  CreateLiveTargetResponse,
  KillSwitchResult,
  LiveAuditEntryDto,
  LiveAuditLogResponse,
  LiveChallengeDto,
  LiveResultsResponse,
  LiveSettingsDto,
  LiveTargetDto,
  LiveTargetsListResponse,
  SetAuditTargetResult,
  VerifyLiveTargetResponse,
} from "./types";

export const LIVE_QUERY_KEY = ["live"] as const;
export const liveSettingsKey = [...LIVE_QUERY_KEY, "settings"] as const;
export const liveTargetsKey = [...LIVE_QUERY_KEY, "targets"] as const;
export const liveChallengeKey = (id: string) => [...LIVE_QUERY_KEY, "challenge", id] as const;
export const liveAuditLogKey = [...LIVE_QUERY_KEY, "audit-log"] as const;
export const liveResultsKey = (auditId: string | null) => [...LIVE_QUERY_KEY, "results", auditId ?? "none"] as const;
export const liveAuditListKey = (projectId: string | null) => [...LIVE_QUERY_KEY, "audit-list", projectId ?? "none"] as const;

const enc = encodeURIComponent;

async function write<T>(path: string, method: "POST" | "PUT", body?: unknown): Promise<T> {
  await ensureCsrf();
  return apiFetch<T>(path, { method, body });
}

// The 5a API returns bare arrays for list routes; they are wrapped here so the pages keep their shapes.
export const getLiveSettings = (signal?: AbortSignal) => apiFetch<LiveSettingsDto>("/live/settings", { signal });
export const getLiveTargets = async (signal?: AbortSignal): Promise<LiveTargetsListResponse> => ({
  targets: await apiFetch<LiveTargetDto[]>("/live/targets", { signal }),
});
export const getLiveChallenge = (id: string, signal?: AbortSignal) =>
  apiFetch<LiveChallengeDto>(`/live/targets/${enc(id)}/challenge`, { signal });
export const getLiveAuditLog = async (signal?: AbortSignal): Promise<LiveAuditLogResponse> => ({
  entries: await apiFetch<LiveAuditEntryDto[]>("/live/audit", { signal }),
});
/** 5b: results are per audit. Empty `runs` with featureEnabled:false is the normal answer while the platform flag is off. */
export const getLiveResults = (auditId: string, signal?: AbortSignal) =>
  apiFetch<LiveResultsResponse>(`/live-results/audits/${enc(auditId)}`, { signal });

export const useLiveSettings = (): UseQueryResult<LiveSettingsDto> =>
  useQuery({ queryKey: liveSettingsKey, queryFn: ({ signal }) => getLiveSettings(signal) });

export const useLiveTargets = (): UseQueryResult<LiveTargetsListResponse> =>
  useQuery({ queryKey: liveTargetsKey, queryFn: ({ signal }) => getLiveTargets(signal) });

export const useLiveChallenge = (id: string, enabled: boolean): UseQueryResult<LiveChallengeDto> =>
  useQuery({ queryKey: liveChallengeKey(id), queryFn: ({ signal }) => getLiveChallenge(id, signal), enabled });

export const useLiveAuditLog = (): UseQueryResult<LiveAuditLogResponse> =>
  useQuery({ queryKey: liveAuditLogKey, queryFn: ({ signal }) => getLiveAuditLog(signal) });

export const useLiveResults = (auditId: string | null): UseQueryResult<LiveResultsResponse> =>
  useQuery({
    queryKey: liveResultsKey(auditId),
    queryFn: ({ signal }) => getLiveResults(auditId as string, signal),
    enabled: auditId !== null && auditId !== "",
  });

/** Audits of one project, for the audit picker (existing route GET audits?projectId=). */
export const useLiveAuditList = (projectId: string | null): UseQueryResult<AuditListResponse> =>
  useQuery({
    queryKey: liveAuditListKey(projectId),
    queryFn: ({ signal }) => listAudits(projectId as string, signal),
    enabled: projectId !== null && projectId !== "",
  });

/** Every live mutation refreshes settings, targets and the history, so the screen never shows stale gates. */
function useLiveMutation<TIn, TOut>(fn: (input: TIn) => Promise<TOut>): UseMutationResult<TOut, unknown, TIn> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => void qc.invalidateQueries({ queryKey: LIVE_QUERY_KEY }),
  });
}

export const useCreateLiveTarget = () =>
  useLiveMutation((body: CreateLiveTargetRequest) => write<CreateLiveTargetResponse>("/live/targets", "POST", body));

/** 5a answers { verified, outcome }; the outcome code doubles as the failure code (null when verified). */
export const useVerifyLiveTarget = () =>
  useLiveMutation(async (a: { id: string; body: VerifyLiveTargetRequest }): Promise<VerifyLiveTargetResponse> => {
    const r = await write<{ verified: boolean; outcome: string }>(`/live/targets/${enc(a.id)}/verify`, "POST", a.body);
    return { verified: r.verified, failureCode: r.verified ? null : r.outcome };
  });

// caps, revoke and opt-in answer 204 (no body); the mutation wrapper refetches settings/targets afterwards.
export const useUpdateLiveCaps = () =>
  useLiveMutation((a: { id: string; body: UpdateLiveCapsRequest }) => write<void>(`/live/targets/${enc(a.id)}/caps`, "PUT", a.body));

export const useRevokeLiveTarget = () =>
  useLiveMutation((id: string) => write<void>(`/live/targets/${enc(id)}/revoke`, "POST"));

export const useUpdateLiveOptIn = () =>
  useLiveMutation((body: LiveOptInRequest) => write<void>("/live/settings/opt-in", "PUT", body));

export const useOrgKillSwitch = () =>
  useLiveMutation((body: OrgKillSwitchRequest) => write<KillSwitchResult>("/live/settings/kill-switch", "PUT", body));

/** 5b: record which live target an audit is tested against. The first choice for an audit stands (append-only table). */
export const useSetAuditLiveTarget = () =>
  useLiveMutation((a: { auditId: string; body: SetAuditTargetRequest }) =>
    write<SetAuditTargetResult>(`/live-results/audits/${enc(a.auditId)}/target`, "PUT", a.body),
  );
