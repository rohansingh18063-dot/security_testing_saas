"use client";

// Settings API client (contract 7: org policy, members, audit log, delete source).
// Types come from @audit/shared (settings-api.ts, owner workstream F shared-reports);
// they are imported type-only so this file compiles even before the schemas are
// re-exported at runtime. The integrator must re-export them from the shared index.

import type {
  AuditLogListResponse,
  MeResponse,
  MembersResponse,
  OrgPolicyDto,
} from "@audit/shared";
import { keepPreviousData, useQuery, useMutation, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, apiFetch } from "./api-client";
import { ensureCsrf } from "./auth-api";

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

export const POLICY_QUERY_KEY = ["settings", "policy"] as const;
export const MEMBERS_QUERY_KEY = ["settings", "members"] as const;
export const SETTINGS_ME_QUERY_KEY = ["settings", "me"] as const;

/** Partial update body for PUT /org/policy (every field optional). */
export type OrgPolicyUpdate = Partial<OrgPolicyDto>;

export interface AuditLogFilters {
  action?: string;
  /** ISO date or datetime. */
  from?: string;
  to?: string;
}

export interface AuditLogParams extends AuditLogFilters {
  limit: number;
  offset: number;
}

/**
 * Response of POST /projects/:id/delete-source. The contract does not fix the body,
 * so everything is optional and read defensively (see deletion.ts).
 */
export interface DeleteSourceResponse {
  id?: string;
  deletionId?: string;
  status?: string;
  error?: string | null;
}

export function getPolicy(signal?: AbortSignal): Promise<OrgPolicyDto> {
  return apiFetch<OrgPolicyDto>("/org/policy", { signal });
}

export async function updatePolicy(patch: OrgPolicyUpdate): Promise<OrgPolicyDto> {
  await ensureCsrf();
  return apiFetch<OrgPolicyDto>("/org/policy", { method: "PUT", body: patch });
}

export function getMembers(signal?: AbortSignal): Promise<MembersResponse> {
  return apiFetch<MembersResponse>("/org/members", { signal });
}

export function getMe(signal?: AbortSignal): Promise<MeResponse> {
  return apiFetch<MeResponse>("/me", { signal });
}

function auditLogQuery(p: AuditLogFilters & { limit?: number; offset?: number }): string {
  const sp = new URLSearchParams();
  if (p.limit !== undefined) sp.set("limit", String(p.limit));
  if (p.offset !== undefined) sp.set("offset", String(p.offset));
  if (p.action) sp.set("action", p.action);
  if (p.from) sp.set("from", p.from);
  if (p.to) sp.set("to", p.to);
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

export function getAuditLog(params: AuditLogParams, signal?: AbortSignal): Promise<AuditLogListResponse> {
  return apiFetch<AuditLogListResponse>(`/audit-log${auditLogQuery(params)}`, { signal });
}

/** Body is DeleteSourceRequestSchema { confirmName }; the API compares the name itself. */
export async function deleteSourceNow(projectId: string, confirmName: string): Promise<DeleteSourceResponse> {
  await ensureCsrf();
  return apiFetch<DeleteSourceResponse>(`/projects/${encodeURIComponent(projectId)}/delete-source`, {
    method: "POST",
    body: { confirmName },
  });
}

/**
 * Downloads the audit log CSV with the session cookie, then saves it. The file
 * name is fixed here, never taken from the response.
 */
export async function downloadAuditLogCsv(filters: AuditLogFilters): Promise<void> {
  const res = await fetch(`${BASE_URL}/audit-log/export.csv${auditLogQuery(filters)}`, { credentials: "include" });
  if (!res.ok) {
    let code = "unknown_error";
    let message = res.statusText || "Export failed";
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
    a.download = "audit-log.csv";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function usePolicy(): UseQueryResult<OrgPolicyDto> {
  return useQuery({ queryKey: POLICY_QUERY_KEY, queryFn: ({ signal }) => getPolicy(signal) });
}

export function useMembers(): UseQueryResult<MembersResponse> {
  return useQuery({ queryKey: MEMBERS_QUERY_KEY, queryFn: ({ signal }) => getMembers(signal) });
}

/** Current user (for the owner/member check). */
export function useSettingsMe(): UseQueryResult<MeResponse> {
  return useQuery({ queryKey: SETTINGS_ME_QUERY_KEY, queryFn: ({ signal }) => getMe(signal) });
}

export function useAuditLog(params: AuditLogParams): UseQueryResult<AuditLogListResponse> {
  return useQuery({
    queryKey: ["settings", "audit-log", params.limit, params.offset, params.action ?? "", params.from ?? "", params.to ?? ""],
    queryFn: ({ signal }) => getAuditLog(params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useUpdatePolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: OrgPolicyUpdate) => updatePolicy(patch),
    onSuccess: (data) => {
      qc.setQueryData(POLICY_QUERY_KEY, data);
    },
  });
}
