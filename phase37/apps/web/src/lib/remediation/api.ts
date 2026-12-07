"use client";

// React Query hooks for the AI Fix Center. Every path below exists in the staged API controllers:
//   apps/api/src/remediation/remediation.controller.ts   (4b)   base /v1/remediation
//   apps/api/src/sandbox/sandbox.controller.ts           (4a)   base /v1/sandbox
//   apps/api/src/github-write/github-write.controller.ts (4c)   github/write/* and remediation/patches/:id/pull-request
// Paths are relative to the /v1 base in api-client.ts. All writes are session + CSRF (ensureCsrf first).
//
//   GET  /remediation/status                                  -> RemediationStatusDto
//   GET  /remediation/findings/:findingId/templates           -> FixTemplateSummary[]
//   GET  /remediation/patches?projectId=&findingId=           -> { patches: PatchDto[] }
//   GET  /remediation/patches/:id                             -> PatchDto
//   GET  /remediation/patches/:id/events                      -> { events: PatchEventDto[] }
//   POST /remediation/patches/template  {findingId,templateId,params,delivery} -> PatchDto
//   POST /remediation/patches/ai        {findingId,delivery}                    -> PatchDto
//   POST /remediation/patches/:id/approve  {reason,diffSha256,dependencyAck,extraPathAck} -> PatchDto
//   POST /remediation/patches/:id/reject   {reason}           -> PatchDto
//   POST /remediation/patches/:id/apply                       -> PatchDto   ("I applied it", file delivery only)
//   POST /remediation/patches/:id/verify                      -> 202 {queued, testsWillRun}
//   POST /remediation/patches/:id/rollback {reason}           -> PatchDto
//   GET  /remediation/bundle?ids=<uuid,uuid>                  -> application/zip (approved, file delivery)
//   GET  /remediation/patches/:patchId/pull-request           -> RemediationPrDto (404 = none yet)
//   POST /remediation/patches/:patchId/pull-request {confirmCiPaths?} -> RemediationPrDto
//   GET  /sandbox/gate                                        -> SandboxGateStatusDto
//   POST /sandbox/opt-in | /sandbox/opt-out | /sandbox/g4-acknowledge  (owner only) -> SandboxGateStatusDto
//   GET  /github/write/status?installationId=                 -> GithubWriteStatusDto
//   POST /github/write/optin {installationId,acknowledged,ackVersion}  (owner) -> GithubWriteStatusDto
//   POST /github/write/optin/confirm | /github/write/optin/revoke {installationId} -> GithubWriteStatusDto

import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, apiFetch } from "../api-client";
import { ensureCsrf } from "../auth-api";
import { useMe } from "../session";
import type {
  ApprovePatchRequest,
  CreatePullRequestRequest,
  FixTemplateSummary,
  GithubWriteStatusDto,
  PatchDto,
  PatchEventsResponse,
  PatchListResponse,
  ProposeAiPatchRequest,
  ProposeTemplatePatchRequest,
  RejectPatchRequest,
  RemediationPrDto,
  RemediationStatusDto,
  RollbackPatchRequest,
  SandboxGateStatusDto,
  VerifyRequestedResponse,
  Viewer,
  WriteOptInRequest,
} from "./types";

export const REMEDIATION_KEY = ["remediation"] as const;
export const statusKey = ["remediation", "status"] as const;
export const patchesKey = (projectId?: string | null, findingId?: string | null) =>
  ["remediation", "patches", projectId ?? "all", findingId ?? "all"] as const;
export const patchKey = (id: string) => ["remediation", "patch", id] as const;
export const patchEventsKey = (id: string) => ["remediation", "patch", id, "events"] as const;
export const prKey = (id: string) => ["remediation", "patch", id, "pull-request"] as const;
export const templatesKey = (findingId: string) => ["remediation", "templates", findingId] as const;
const verifyWatchKey = (id: string) => ["remediation", "verify-watch", id] as const;
export const sandboxGateKey = ["sandbox", "gate"] as const;
export const writeStatusKey = (installationId: string) => ["github", "write-status", installationId] as const;

/** Poll interval while a verification we asked for has not produced a new result yet. */
const POLL_MS = 4000;
const POLL_GIVE_UP_MS = 10 * 60 * 1000;

const p = (id: string) => encodeURIComponent(id);

// ----------------------------------------------------------------------------- who am I

/** The signed-in person as the UI needs them. undefined until /me loads (buttons that need a role stay off). */
export function useViewer(): Viewer | undefined {
  const me = useMe();
  return me.data ? { userId: me.data.user.id, role: me.data.role } : undefined;
}

// ----------------------------------------------------------------------------- reads

export function useRemediationStatus(): UseQueryResult<RemediationStatusDto> {
  return useQuery({ queryKey: statusKey, queryFn: ({ signal }) => apiFetch<RemediationStatusDto>("/remediation/status", { signal }) });
}

export function useSandboxGate(): UseQueryResult<SandboxGateStatusDto> {
  return useQuery({ queryKey: sandboxGateKey, queryFn: ({ signal }) => apiFetch<SandboxGateStatusDto>("/sandbox/gate", { signal }) });
}

export function usePatches(filter: { projectId?: string | null; findingId?: string | null } = {}): UseQueryResult<PatchListResponse> {
  return useQuery({
    queryKey: patchesKey(filter.projectId, filter.findingId),
    queryFn: ({ signal }) => {
      const sp = new URLSearchParams();
      if (filter.projectId) sp.set("projectId", filter.projectId);
      if (filter.findingId) sp.set("findingId", filter.findingId);
      const qs = sp.toString();
      return apiFetch<PatchListResponse>(`/remediation/patches${qs ? `?${qs}` : ""}`, { signal });
    },
  });
}

export function usePatch(id: string): UseQueryResult<PatchDto> {
  const qc = useQueryClient();
  return useQuery({
    queryKey: patchKey(id),
    queryFn: ({ signal }) => apiFetch<PatchDto>(`/remediation/patches/${p(id)}`, { signal }),
    // After "Verify" the API answers 202 and the worker records the result later: poll until a NEW verification
    // (different id from the one we saw when we asked) appears, and give up after ten minutes.
    refetchInterval: (q) => {
      const w = qc.getQueryData<{ startedAt: number; baseline: string | null }>(verifyWatchKey(id));
      if (!w || Date.now() - w.startedAt > POLL_GIVE_UP_MS) return false;
      return (q.state.data?.verification?.id ?? null) !== w.baseline ? false : POLL_MS;
    },
  });
}

export function usePatchEvents(id: string): UseQueryResult<PatchEventsResponse> {
  return useQuery({ queryKey: patchEventsKey(id), queryFn: ({ signal }) => apiFetch<PatchEventsResponse>(`/remediation/patches/${p(id)}/events`, { signal }) });
}

export function useTemplates(findingId: string | null): UseQueryResult<FixTemplateSummary[]> {
  return useQuery({
    queryKey: templatesKey(findingId ?? ""),
    queryFn: ({ signal }) => apiFetch<FixTemplateSummary[]>(`/remediation/findings/${p(findingId as string)}/templates`, { signal }),
    enabled: findingId !== null,
    retry: false,
  });
}

/** null = this patch has no pull request yet (the API answers 404). Only asked for pull-request delivery. */
export function usePullRequest(patchId: string, enabled: boolean): UseQueryResult<RemediationPrDto | null> {
  return useQuery({
    queryKey: prKey(patchId),
    enabled,
    retry: false,
    queryFn: async ({ signal }) => {
      try {
        return await apiFetch<RemediationPrDto>(`/remediation/patches/${p(patchId)}/pull-request`, { signal });
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
  });
}

export function useGithubWriteStatus(installationId: string): UseQueryResult<GithubWriteStatusDto> {
  return useQuery({
    queryKey: writeStatusKey(installationId),
    queryFn: ({ signal }) => apiFetch<GithubWriteStatusDto>(`/github/write/status?installationId=${p(installationId)}`, { signal }),
    retry: false,
  });
}

// ----------------------------------------------------------------------------- writes

async function post<T>(path: string, body?: unknown): Promise<T> {
  await ensureCsrf();
  return apiFetch<T>(path, { method: "POST", body: body ?? {} });
}

/** After any write the patch, its events, its pull request and every list may have changed. */
function useAfterPatchWrite() {
  const qc = useQueryClient();
  return (id: string) => {
    void qc.invalidateQueries({ queryKey: patchKey(id) });
    void qc.invalidateQueries({ queryKey: ["remediation", "patches"] });
  };
}

export function useProposeTemplate(): UseMutationResult<PatchDto, unknown, ProposeTemplatePatchRequest> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: ProposeTemplatePatchRequest) => post<PatchDto>("/remediation/patches/template", req),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["remediation", "patches"] }),
  });
}

export function useProposeAi(): UseMutationResult<PatchDto, unknown, ProposeAiPatchRequest> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: ProposeAiPatchRequest) => post<PatchDto>("/remediation/patches/ai", req),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["remediation", "patches"] }),
  });
}

export function useApprovePatch(id: string): UseMutationResult<PatchDto, unknown, ApprovePatchRequest> {
  const done = useAfterPatchWrite();
  return useMutation({ mutationFn: (req: ApprovePatchRequest) => post<PatchDto>(`/remediation/patches/${p(id)}/approve`, req), onSuccess: () => done(id) });
}

export function useRejectPatch(id: string): UseMutationResult<PatchDto, unknown, RejectPatchRequest> {
  const done = useAfterPatchWrite();
  return useMutation({ mutationFn: (req: RejectPatchRequest) => post<PatchDto>(`/remediation/patches/${p(id)}/reject`, req), onSuccess: () => done(id) });
}

/** "I applied this patch myself" (file delivery). Pull-request delivery is marked applied by the server. */
export function useMarkApplied(id: string): UseMutationResult<PatchDto, unknown, void> {
  const done = useAfterPatchWrite();
  return useMutation({ mutationFn: () => post<PatchDto>(`/remediation/patches/${p(id)}/apply`), onSuccess: () => done(id) });
}

export function useVerifyPatch(id: string): UseMutationResult<VerifyRequestedResponse, unknown, void> {
  const qc = useQueryClient();
  const done = useAfterPatchWrite();
  return useMutation({
    mutationFn: () => post<VerifyRequestedResponse>(`/remediation/patches/${p(id)}/verify`),
    onSuccess: () => {
      const cur = qc.getQueryData<PatchDto>(patchKey(id));
      qc.setQueryData(verifyWatchKey(id), { startedAt: Date.now(), baseline: cur?.verification?.id ?? null });
      done(id);
      void qc.invalidateQueries({ queryKey: patchEventsKey(id) });
    },
  });
}

export function useRollbackPatch(id: string): UseMutationResult<PatchDto, unknown, RollbackPatchRequest> {
  const done = useAfterPatchWrite();
  return useMutation({
    mutationFn: (req: RollbackPatchRequest) => post<PatchDto>(`/remediation/patches/${p(id)}/rollback`, req),
    onSuccess: () => {
      done(id);
    },
  });
}

export function useCreatePullRequest(patchId: string): UseMutationResult<RemediationPrDto, unknown, CreatePullRequestRequest> {
  const qc = useQueryClient();
  const done = useAfterPatchWrite();
  return useMutation({
    mutationFn: (req: CreatePullRequestRequest) => post<RemediationPrDto>(`/remediation/patches/${p(patchId)}/pull-request`, req),
    onSuccess: (data) => {
      qc.setQueryData(prKey(patchId), data);
      done(patchId); // the server marks the patch applied when the pull request exists
    },
  });
}

// ---- Mode B (owner only on the server)

function useGateWrite(path: "/sandbox/opt-in" | "/sandbox/opt-out" | "/sandbox/g4-acknowledge"): UseMutationResult<SandboxGateStatusDto, unknown, { acknowledgeRisk: true; noticeVersion: string } | void> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => post<SandboxGateStatusDto>(path, body ?? {}),
    onSuccess: (data) => {
      qc.setQueryData(sandboxGateKey, data);
      void qc.invalidateQueries({ queryKey: REMEDIATION_KEY });
    },
  });
}
export const useSandboxOptIn = () => useGateWrite("/sandbox/opt-in");
export const useSandboxOptOut = () => useGateWrite("/sandbox/opt-out");
export const useSandboxAcknowledge = () => useGateWrite("/sandbox/g4-acknowledge");

// ---- GitHub write scope (owner only on the server)

function useWriteMutation<B>(path: string, installationId: string): UseMutationResult<GithubWriteStatusDto, unknown, B> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: B) => post<GithubWriteStatusDto>(path, body),
    onSuccess: (data) => qc.setQueryData(writeStatusKey(installationId), data),
  });
}
export const useWriteOptIn = (installationId: string) => useWriteMutation<WriteOptInRequest>("/github/write/optin", installationId);
export const useWriteConfirm = (installationId: string) => useWriteMutation<{ installationId: string }>("/github/write/optin/confirm", installationId);
export const useWriteRevoke = (installationId: string) => useWriteMutation<{ installationId: string }>("/github/write/optin/revoke", installationId);

// ----------------------------------------------------------------------------- download

/**
 * Downloads the ZIP bundle (GET /remediation/bundle?ids=...) through the authenticated endpoint and saves it.
 * The saved file name is fixed here; the server's Content-Disposition name is not used.
 */
export async function downloadBundle(ids: string[]): Promise<void> {
  const base = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";
  const res = await fetch(`${base}/remediation/bundle?ids=${ids.map(p).join(",")}`, { credentials: "include" });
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
    a.download = ids.length === 1 ? `fix-${ids[0]}.zip` : "fixes.zip";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
