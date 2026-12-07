"use client";

// API client for readiness, advisory evidence and report PDFs. Every path below exists in the staged API:
//   GET  /v1/readiness?auditId=                    (ReadinessController.verdict)
//   GET  /v1/advisory/overview?projectId=          (AdvisoryController.overview)
//   POST /v1/advisory/evidence                     (addEvidence)
//   POST /v1/advisory/evidence/:id/withdraw        (withdraw)
//   POST /v1/advisory/business-rules               (saveRules)
//   POST /v1/advisory/hypotheses/:id/review        (review)
//   GET|POST /v1/reports/pdf, GET /v1/reports/pdf/:id/link, GET /v1/reports/pdf/:id/download?token=
// Session cookie + CSRF header on writes (via apiFetch). No response body is ever logged.

import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, apiFetch } from "../api-client";
import { ensureCsrf } from "../auth-api";
import type {
  AdvisoryOverviewDto,
  EvidenceCreateRequest,
  EvidenceItemDto,
  HypothesisDto,
  HypothesisReviewRequest,
  PdfReportDto,
  PdfReportLinkResponse,
  ReadinessDto,
} from "./types";

export const readinessQueryKey = (auditId: string) => ["readiness", auditId] as const;
export const overviewQueryKey = (projectId: string) => ["advisory", "overview", projectId] as const;

export function getReadiness(auditId: string, signal?: AbortSignal): Promise<ReadinessDto> {
  return apiFetch<ReadinessDto>(`/readiness?auditId=${encodeURIComponent(auditId)}`, { signal });
}
export function getAdvisoryOverview(projectId: string, signal?: AbortSignal): Promise<AdvisoryOverviewDto> {
  return apiFetch<AdvisoryOverviewDto>(`/advisory/overview?projectId=${encodeURIComponent(projectId)}`, { signal });
}
export async function createEvidence(body: EvidenceCreateRequest): Promise<EvidenceItemDto> {
  await ensureCsrf();
  return apiFetch<EvidenceItemDto>("/advisory/evidence", { method: "POST", body });
}
export async function withdrawEvidence(id: string): Promise<EvidenceItemDto> {
  await ensureCsrf();
  return apiFetch<EvidenceItemDto>(`/advisory/evidence/${encodeURIComponent(id)}/withdraw`, { method: "POST" });
}
export async function saveBusinessRules(projectId: string, rulesText: string): Promise<{ version: number }> {
  await ensureCsrf();
  return apiFetch<{ version: number }>("/advisory/business-rules", { method: "POST", body: { projectId, rulesText } });
}
export async function reviewHypothesis(id: string, body: HypothesisReviewRequest): Promise<HypothesisDto> {
  await ensureCsrf();
  return apiFetch<HypothesisDto>(`/advisory/hypotheses/${encodeURIComponent(id)}/review`, { method: "POST", body });
}

export function useReadiness(auditId: string | null): UseQueryResult<ReadinessDto> {
  return useQuery({
    queryKey: readinessQueryKey(auditId ?? ""),
    queryFn: ({ signal }) => getReadiness(auditId as string, signal),
    enabled: !!auditId,
  });
}
export function useAdvisoryOverview(projectId: string | null): UseQueryResult<AdvisoryOverviewDto> {
  return useQuery({
    queryKey: overviewQueryKey(projectId ?? ""),
    queryFn: ({ signal }) => getAdvisoryOverview(projectId as string, signal),
    enabled: !!projectId,
  });
}

function useInvalidateOverview(projectId: string): () => void {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: overviewQueryKey(projectId) });
}

export function useAddEvidence(projectId: string): UseMutationResult<EvidenceItemDto, Error, EvidenceCreateRequest> {
  const done = useInvalidateOverview(projectId);
  return useMutation({ mutationFn: createEvidence, onSuccess: done });
}
export function useWithdrawEvidence(projectId: string): UseMutationResult<EvidenceItemDto, Error, string> {
  const done = useInvalidateOverview(projectId);
  return useMutation({ mutationFn: withdrawEvidence, onSuccess: done });
}
export function useSaveBusinessRules(projectId: string): UseMutationResult<{ version: number }, Error, string> {
  const done = useInvalidateOverview(projectId);
  return useMutation({ mutationFn: (text: string) => saveBusinessRules(projectId, text), onSuccess: done });
}
export function useReviewHypothesis(projectId: string): UseMutationResult<HypothesisDto, Error, { id: string; body: HypothesisReviewRequest }> {
  const done = useInvalidateOverview(projectId);
  return useMutation({ mutationFn: ({ id, body }) => reviewHypothesis(id, body), onSuccess: done });
}

// ------------------------------------------------------------------------------------------------ PDF
const apiBase = (): string => process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

export function listPdfReports(signal?: AbortSignal): Promise<{ reports: PdfReportDto[] }> {
  return apiFetch<{ reports: PdfReportDto[] }>("/reports/pdf", { signal });
}
export async function createPdfReport(auditId: string): Promise<PdfReportDto> {
  await ensureCsrf();
  return apiFetch<PdfReportDto>("/reports/pdf", { method: "POST", body: { auditId } });
}
export function getPdfLink(id: string, signal?: AbortSignal): Promise<PdfReportLinkResponse> {
  return apiFetch<PdfReportLinkResponse>(`/reports/pdf/${encodeURIComponent(id)}/link`, { signal });
}

/** Newest stored PDF for an audit, or undefined. Pure; unexpired only. */
export function pickPdfForAudit(reports: readonly PdfReportDto[], auditId: string, nowMs: number = Date.now()): PdfReportDto | undefined {
  let best: PdfReportDto | undefined;
  for (const r of reports) {
    if (r.auditId !== auditId) continue;
    const exp = Date.parse(r.expiresAt);
    if (!Number.isNaN(exp) && exp <= nowMs) continue;
    if (!best || Date.parse(r.createdAt) > Date.parse(best.createdAt)) best = r;
  }
  return best;
}

/** The API returns a path starting with /v1/. Only that shape is accepted, and it is joined to the API origin. */
export function resolveDownloadUrl(linkUrl: string, base: string = apiBase()): string {
  if (!/^\/v1\/reports\/pdf\/[0-9a-f-]{36}\/download\?token=[^\s#]+$/i.test(linkUrl)) {
    throw new ApiError(502, "unexpected_link", "The server returned an unexpected download link. Please try again.");
  }
  return `${new URL(base).origin}${linkUrl}`;
}

/**
 * Finds (or creates) the PDF for an audit, asks for a short-lived download link, then fetches it with the session
 * cookie and saves it. The file name is fixed here, never taken from the response, and the response must be a PDF.
 */
export async function downloadAuditPdf(auditId: string): Promise<void> {
  const existing = pickPdfForAudit((await listPdfReports()).reports, auditId);
  const pdf = existing ?? (await createPdfReport(auditId));
  const link = await getPdfLink(pdf.id);
  const res = await fetch(resolveDownloadUrl(link.url), { credentials: "include" });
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
  if (!(res.headers.get("content-type") ?? "").toLowerCase().startsWith("application/pdf")) {
    throw new ApiError(502, "unexpected_content_type", "The server did not return a PDF. Please try again.");
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = `audit-report-${pdf.id}.pdf`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
