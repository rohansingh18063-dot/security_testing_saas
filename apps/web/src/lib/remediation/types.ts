// Wire types for the AI Fix Center. NOTHING is declared locally any more: every DTO is the type the API itself
// returns, taken from @audit/shared (remediation.ts = 4b, sandbox.ts = 4a, github-write.ts = 4c).
// Type-only exports: this file adds no runtime import, so it is safe to load in unit tests.

export type {
  ApprovalDto,
  ApprovePatchRequest,
  FixTemplateSummary,
  NewDependency,
  PatchDelivery,
  PatchDto,
  PatchEventDto,
  PatchEventsResponse,
  PatchListResponse,
  PatchOrigin,
  PatchState,
  ProposeAiPatchRequest,
  ProposeTemplatePatchRequest,
  RejectPatchRequest,
  RemediationStatusDto,
  RollbackPatchRequest,
  TestStatus,
  ValidationFinding,
  ValidationReport,
  ValidationStatus,
  VerificationDto,
  VerificationEvidenceDto,
  VerificationOutcome,
  VerifyRequestedResponse,
} from "@audit/shared";

export type { SandboxGateStatusDto } from "@audit/shared";

export type {
  CreatePullRequestRequest,
  GithubWriteStatusDto,
  PrStatus,
  RemediationPrDto,
  WriteInstallationRef,
  WriteOptInRequest,
  WriteOptInState,
} from "@audit/shared";

/** The signed-in person, reduced to what the UI needs for its (advisory) button gating. The server decides. */
export interface Viewer {
  userId: string;
  role: string;
}
