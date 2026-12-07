// Customer compliance endpoints (owner session): GET /v1/compliance/controls, /evidence, /summary, /report.json|csv and
// POST /v1/compliance/evidence. Plain fetch helpers (no hooks) so the page can fall back to the static catalogue when
// the API errors. Nothing here uses the staff routes.
import { apiFetch, ApiError } from "@/lib/api-client";
import { ensureCsrf } from "@/lib/auth-api";
import type { CreateOrgEvidenceRequest, OrgControlState, OrgEvidenceDto, OrgReadinessSummary } from "@audit/shared";

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

export const getControls = (signal?: AbortSignal) => apiFetch<{ version: string; controls: OrgControlState[] }>("/compliance/controls", { signal });
export const getEvidence = (signal?: AbortSignal) => apiFetch<{ evidence: OrgEvidenceDto[] }>("/compliance/evidence", { signal });
export const getSummary = (signal?: AbortSignal) => apiFetch<OrgReadinessSummary>("/compliance/summary", { signal });
export async function postEvidence(body: CreateOrgEvidenceRequest): Promise<OrgEvidenceDto> {
  await ensureCsrf();
  return apiFetch<OrgEvidenceDto>("/compliance/evidence", { method: "POST", body });
}

export type ReportFormat = "json" | "csv";

/** Downloads the readiness report (text) with the session cookie. The file name is fixed here. */
export async function downloadReport(format: ReportFormat): Promise<void> {
  const res = await fetch(`${BASE_URL}/compliance/report.${format}`, { credentials: "include" });
  if (!res.ok) throw new ApiError(res.status, "report_failed", res.statusText || "Download failed", res.headers.get("x-request-id") ?? undefined);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = `compliance-readiness.${format}`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
