// Wire types for /v1/readiness, /v1/advisory and /v1/reports/pdf. They are the REAL DTOs from @audit/shared
// (packages/shared/src/readiness.ts, advisory.ts, reports-pdf.ts). Type-only re-exports: nothing here is a runtime
// import, so the web bundle does not pull in zod from the shared package.

import type { Outcome } from "@/components/OutcomeBadge";

export type {
  AdvisoryOverviewDto,
  EvidenceCreateRequest,
  EvidenceItemDto,
  EvidenceStatus,
  HypothesisDto,
  HypothesisReviewRequest,
  PdfReportDto,
  PdfReportLinkResponse,
  ReadinessDto,
  ReadinessItem,
  ReadinessResult,
  ReadinessVerdict,
} from "@audit/shared";

/** What the page may show. 'cannot_be_assessed' is client-only: used when the server verdict is unrecognised. */
export type UiVerdict = "not_ready" | "cannot_be_assessed" | "conditionally_ready" | "ready_based_on_assessed_scope";

export type EvidenceModuleId = "17" | "18";
export type SlotStatus = "evidence_current" | "evidence_expired" | "no_evidence";

export type { Outcome };
