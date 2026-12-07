// Types for the Performance Center and live targets pages.
// Every DTO comes from the staged shared contracts, so the web and the API cannot drift:
//   5a: packages/shared/src/live-targets.ts  (settings, targets, challenge, audit trail, caps, refusal and stop codes)
//   5b: packages/shared/src/live-results.ts  (LiveResultsResponse with runs[], one LiveRunResultDto per tool run)
// Nothing here is guessed. The only local types are view helpers and thin wrappers around bare-array answers.

import type {
  LiveAuditEntryDto,
  LiveCaps,
  LiveChallengeDto,
  LiveEnvironment,
  LiveEstimate,
  LiveLoadResult,
  LiveMeasurement,
  LiveMetric,
  LiveOptInRequest,
  LivePage,
  LiveRefusalReason,
  LiveResultStatus,
  LiveResultsResponse,
  LiveRunKind,
  LiveRunResultDto,
  LiveSettingsDto,
  LiveStopReason,
  LiveTargetDto,
  LiveTool,
  OwnershipMethod,
} from "@audit/shared";

export type {
  LiveAuditEntryDto,
  LiveCaps,
  LiveChallengeDto,
  LiveEnvironment,
  LiveEstimate,
  LiveLoadResult,
  LiveMeasurement,
  LiveMetric,
  LiveOptInRequest,
  LivePage,
  LiveRefusalReason,
  LiveResultStatus,
  LiveResultsResponse,
  LiveRunKind,
  LiveRunResultDto,
  LiveSettingsDto,
  LiveStopReason,
  LiveTargetDto,
  LiveTool,
  OwnershipMethod,
};

/** What a run needs to be shown as MEASURED: the site, the environment in words and the date. Built from the run, never invented. */
export interface MeasurementContext {
  runId: string;
  /** Host that was measured (host only, no query string). */
  targetHost: string | null;
  /** Plain text built from LiveEnvironment (runner, tool version, throttling, device). */
  environment: string | null;
  /** ISO time the numbers were taken (LiveRunResultDto.measuredAt). */
  measuredAt: string | null;
  /** Tool label. */
  tool: string | null;
}

/**
 * How one run is presented:
 *  - measured:   finished (fully or partly) and carries site, environment and date; numbers may be shown with the MEASURED label.
 *  - not_run:    killed, failed, unavailable or an unknown status. No number is ever shown. Never green.
 *  - incomplete: said it had data but lacks environment, host or a valid date, or is modelled. Held back and counted.
 */
export type RunKind = "measured" | "not_run" | "incomplete";

// The API answers 5a list/audit routes with bare arrays; the client wraps them so pages keep one shape.
export interface LiveTargetsListResponse {
  targets: LiveTargetDto[];
}

export interface LiveAuditLogResponse {
  entries: LiveAuditEntryDto[];
}

export interface CreateLiveTargetResponse {
  target: LiveTargetDto;
  challenge: LiveChallengeDto;
}

/** 5a answers { verified, outcome } (VerifyResult); the client maps outcome to failureCode (null when verified). */
export interface VerifyLiveTargetResponse {
  verified: boolean;
  failureCode: string | null;
}

/** PUT live/settings/kill-switch answer (5a). */
export interface KillSwitchResult {
  killedLeases: number;
}

/** PUT live-results/audits/:auditId/target answer (5b). */
export interface SetAuditTargetResult {
  ok: true;
}
