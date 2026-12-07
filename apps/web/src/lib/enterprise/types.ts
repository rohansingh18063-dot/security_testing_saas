// Types for the enterprise settings pages. Every wire shape comes from @audit/shared, the same
// package the staged API controllers import, so a mismatch is a compile error and not a guess.
// Nothing in these types carries a secret value: DTOs only expose booleans such as hasClientSecret.

export type {
  AssignMemberRoleRequest,
  ByokKeyDto,
  ByokProvider,
  CreateDestinationRequest,
  CreatedDestinationResponse,
  CreateRoleRequest,
  CreateSupportGrantRequest,
  EncryptionStatusDto,
  InvoiceDto,
  LlmEndpointDto,
  MfaPolicyDto,
  MfaPolicyInput,
  MonitoringOverviewDto,
  MonitoringProfile,
  MonitoringRunDto,
  MonitoringScheduleDto,
  MyPermissionsResponse,
  NotificationDeliveryDto,
  NotificationDestinationDto,
  NotificationEventKind,
  OrgRoleDto,
  OrgRoleListResponse,
  PermissionCatalogueResponse,
  PermissionDef,
  PlanDto,
  RbacMemberDto,
  RbacMemberListResponse,
  RedirectUrlResponse,
  ResidencyDto,
  SsoConfigDto,
  SsoConfigInput,
  SubscriptionDto,
  SupportActionDto,
  SupportGrantDto,
  SupportScope,
  UsageSummaryDto,
} from "@audit/shared";

import type { SupportScope } from "@audit/shared";

/** GET /support-access/scopes answers { scopes: SUPPORT_SCOPE_INFO } (a record keyed by scope id). */
export interface SupportScopesResponse {
  scopes: Record<SupportScope, { label: string; includes: string; excludes: string }>;
}

/** Form state for the SSO page. allowedDomains is edited as free text and normalised on save. */
export interface SsoFormState {
  issuer: string;
  clientId: string;
  clientSecret: string;
  allowedDomainsText: string;
  jitEnabled: boolean;
  acceptIdpMfa: boolean;
  enabled: boolean;
}
