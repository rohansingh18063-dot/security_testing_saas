"use client";

// Reports API client (contract 7). Wire types are declared locally, structurally identical to
// the shared `reports.ts` contract, so this file does not depend on the integrator re-exporting
// them. After integration these may be swapped for imports from "@audit/shared".

import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch } from "./api-client";
import { ensureCsrf } from "./auth-api";

export const REPORT_FORMATS = ["html", "json", "csv"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export interface ReportDto {
  id: string;
  auditId: string;
  projectName: string;
  format: ReportFormat;
  sizeBytes: number;
  manifestHash: string;
  createdAt: string;
  expiresAt: string;
}
export interface ReportListResponse {
  reports: ReportDto[];
}
export interface ReportCreateRequest {
  auditId: string;
  format: ReportFormat;
}
export interface ReportLinkResponse {
  url: string;
  expiresAt: string;
}

/** Same shape as ScoreSummary in @audit/shared scores.ts. */
export interface ManifestScoreSummary {
  formulaVersion: string;
  modules: { moduleId: string; score: number | null; coverage: number; displayed: "score" | "insufficient_coverage"; partial: boolean }[];
  overall: { score: number | null; cap: number; coverage: number; partial: boolean };
  readiness: "not_ready" | "conditionally_ready" | "ready_assessed_scope";
}

/** Findings in a report: masked evidence only, plus package info for dependency findings. */
export interface ReportFinding {
  id?: string;
  moduleId: string;
  ruleId: string;
  title: string;
  severity: string;
  confidence: string;
  filePath: string | null;
  line: number | null;
  evidenceMasked: string | null;
  cwe?: string[];
  package?: { ecosystem: string; name: string; installedVersion: string | null; fixedVersion: string | null } | null;
}

export interface ReportManifest {
  reportVersion: string;
  generatedAt: string;
  audit: {
    id: string;
    projectName: string;
    contentHash: string | null;
    profile: string;
    createdAt: string;
    finishedAt: string | null;
    status: string;
  };
  /** AuditPlan from the audit; the preview does not render it in detail. */
  plan: unknown;
  modules: { moduleId: string; name: string; status: string; reasonCode: string | null; reason: string | null }[];
  scannerManifest: { scanner: string; version: string; moduleId: string }[];
  scores: ManifestScoreSummary | null;
  coverage: { overall: number; partial: boolean } | null;
  findings: ReportFinding[];
  modulesNotAssessed: { moduleId: string; name: string; reasonCode: string | null; reason: string | null }[];
  limitations: string[];
  formulaVersion: string | null;
}

export const REPORTS_QUERY_KEY = ["reports"] as const;
export const reportPreviewQueryKey = (id: string) => ["reports", id, "preview"] as const;

export function listReports(signal?: AbortSignal): Promise<ReportListResponse> {
  return apiFetch<ReportListResponse>("/reports", { signal });
}

export async function createReport(input: ReportCreateRequest): Promise<ReportDto> {
  await ensureCsrf(); // double-submit CSRF header is added by apiFetch on non-GET
  return apiFetch<ReportDto>("/reports", { method: "POST", body: input });
}

export function getReportPreview(id: string, signal?: AbortSignal): Promise<ReportManifest> {
  return apiFetch<ReportManifest>(`/reports/${encodeURIComponent(id)}/preview`, { signal });
}

export function getReportLink(id: string, signal?: AbortSignal): Promise<ReportLinkResponse> {
  return apiFetch<ReportLinkResponse>(`/reports/${encodeURIComponent(id)}/link`, { signal });
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

/**
 * Validates the signed URL returned by the link endpoint before the browser navigates to it:
 * it must resolve to the API's own origin and be a /reports/<id>/download path. Returns the
 * absolute URL, or null when it is unsafe. Pure; `base` is injectable for tests.
 */
export function safeDownloadUrl(url: string, base: string = API_BASE): string | null {
  try {
    const baseUrl = new URL(base);
    const resolved = new URL(url, baseUrl);
    if (resolved.protocol !== "https:" && resolved.protocol !== "http:") return null;
    if (resolved.origin !== baseUrl.origin) return null;
    if (!/\/reports\/[^/]+\/download$/.test(resolved.pathname)) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

/** Asks for a short-lived link, then navigates to it (the response is an attachment). */
export async function openReportDownload(id: string): Promise<void> {
  const link = await getReportLink(id);
  const safe = safeDownloadUrl(link.url);
  if (!safe) throw new Error("The download link was not valid. Please try again.");
  window.location.assign(safe);
}

export function useReports(): UseQueryResult<ReportListResponse> {
  return useQuery({ queryKey: REPORTS_QUERY_KEY, queryFn: ({ signal }) => listReports(signal) });
}

export function useReportPreview(id: string): UseQueryResult<ReportManifest> {
  return useQuery({ queryKey: reportPreviewQueryKey(id), queryFn: ({ signal }) => getReportPreview(id, signal) });
}

export function useCreateReport(): UseMutationResult<ReportDto, Error, ReportCreateRequest> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createReport,
    onSuccess: () => void qc.invalidateQueries({ queryKey: REPORTS_QUERY_KEY }),
  });
}
