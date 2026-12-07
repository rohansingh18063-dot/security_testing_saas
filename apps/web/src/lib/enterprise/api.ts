"use client";

// React Query hooks for the enterprise endpoints. Every path below is a real route of a staged
// controller in phase37/apps/api/src (paths are relative to /v1; the controller is named beside each group).
// GET responses pass through stripSecretFields so a stray secret can never reach state.
// Write hooks never cache request bodies for long: pages call `reset()` after a secret is sent or received.

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { apiFetch, ApiError } from "@/lib/api-client";
import { assertAiEnabled } from "@/lib/ai/gate";
import { ensureCsrf } from "@/lib/auth-api";
import { stripSecretFields } from "./logic";
import type {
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
  MonitoringScheduleDto,
  MyPermissionsResponse,
  NotificationDeliveryDto,
  NotificationDestinationDto,
  NotificationEventKind,
  OrgRoleDto,
  OrgRoleListResponse,
  PermissionCatalogueResponse,
  PlanDto,
  RbacMemberListResponse,
  RedirectUrlResponse,
  ResidencyDto,
  SsoConfigDto,
  SsoConfigInput,
  SubscriptionDto,
  SupportActionDto,
  SupportGrantDto,
  SupportScopesResponse,
  UsageSummaryDto,
} from "./types";

export const ENTERPRISE_KEY = ["enterprise"] as const;

/** Do not retry permission, flag-off or validation errors; they will not fix themselves. */
const retry = (count: number, e: unknown) => !(e instanceof ApiError && (e.status === 503 || (e.status >= 400 && e.status < 500))) && count < 2;

/** `aiGated`: check the server's AI switch first (existing /remediation/status) so an AI-off server sees no 503 in the console. */
function useGet<T>(key: string, path: string, opts: { enabled?: boolean; aiGated?: boolean } = {}): UseQueryResult<T> {
  const qc = useQueryClient();
  return useQuery<T, Error>({
    queryKey: [...ENTERPRISE_KEY, key],
    queryFn: async ({ signal }) => {
      if (opts.aiGated) await assertAiEnabled(qc, signal);
      return stripSecretFields(await apiFetch<T>(path, { signal }));
    },
    enabled: opts.enabled ?? true,
    retry,
    ...(opts.aiGated ? { retryOnMount: false } : {}),
  });
}

function useWrite<B, R = unknown>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: (b: B) => string, body?: (b: B) => unknown) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (b: B): Promise<R> => {
      await ensureCsrf();
      return apiFetch<R>(path(b), { method, body: body ? body(b) : undefined });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ENTERPRISE_KEY }),
  });
}

const enc = encodeURIComponent;

// ---- SSO: SsoAdminController (sso/*, mfa-policy) ----
export const useSsoConfig = () => useGet<SsoConfigDto>("sso", "/sso/config");
export const useSaveSso = () => useWrite<SsoConfigInput, SsoConfigDto>("PUT", () => "/sso/config", (b) => b);
export const useRemoveSso = () => useWrite<void>("DELETE", () => "/sso/config");
/** Answers { redirectUrl }; the page checks it is https and navigates the browser there. */
export const useStartSsoVerify = () => useWrite<void, { redirectUrl: string }>("POST", () => "/sso/config/verify-start");
export const useEnforceSso = () => useWrite<{ enforce: boolean }, SsoConfigDto>("POST", () => "/sso/config/enforce", (b) => b);

// ---- Two-factor rule: SsoAdminController ----
export const useOrgMfaPolicy = () => useGet<MfaPolicyDto>("mfa-policy", "/mfa-policy");
export const useSaveOrgMfaPolicy = () => useWrite<MfaPolicyInput, MfaPolicyDto>("PUT", () => "/mfa-policy", (b) => b);

// ---- Roles and members: RbacController (rbac/*) ----
export const useMyPermissions = () => useGet<MyPermissionsResponse>("rbac-me", "/rbac/me");
export const usePermissionCatalogue = () => useGet<PermissionCatalogueResponse>("rbac-permissions", "/rbac/permissions");
export const useOrgRoles = () => useGet<OrgRoleListResponse>("rbac-roles", "/rbac/roles");
export const useRbacMembers = () => useGet<RbacMemberListResponse>("rbac-members", "/rbac/members");
export const useCreateRole = () => useWrite<CreateRoleRequest, OrgRoleDto>("POST", () => "/rbac/roles", (b) => b);
export const useUpdateRole = () => useWrite<{ id: string; draft: CreateRoleRequest }, OrgRoleDto>("PUT", (b) => `/rbac/roles/${enc(b.id)}`, (b) => b.draft);
export const useDeleteRole = () => useWrite<string>("DELETE", (id) => `/rbac/roles/${enc(id)}`);
export const useAssignMemberRole = () =>
  useWrite<{ userId: string } & AssignMemberRoleRequest>("PUT", (b) => `/rbac/members/${enc(b.userId)}/role`, (b) => ({ baseRole: b.baseRole, customRoleId: b.customRoleId }));
export const useRemoveMember = () => useWrite<string>("DELETE", (userId) => `/rbac/members/${enc(userId)}`);

// ---- Keys and region: CryptoKeysController (org/encryption, org/byok-keys, org/llm-endpoints), ResidencyController ----
export const useEncryption = () => useGet<EncryptionStatusDto>("encryption", "/org/encryption");
/** 503 ai_disabled while FEATURE_AI_ENABLED is off. */
export const useByokKeys = () => useGet<ByokKeyDto[]>("byok", "/org/byok-keys", { aiGated: true });
export const useSetByokKey = () => useWrite<{ ref: string; provider: ByokProvider; secret: string }, ByokKeyDto>("POST", () => "/org/byok-keys", (b) => b);
export const useRevokeByokKey = () => useWrite<{ ref: string }, ByokKeyDto>("POST", () => "/org/byok-keys/revoke", (b) => b);
export const useLlmEndpoints = () => useGet<LlmEndpointDto[]>("llm-endpoints", "/org/llm-endpoints", { aiGated: true });
export const useSetLlmEndpoint = () =>
  useWrite<{ name: string; baseUrl: string; model: string; apiKeyRef: string | null }, LlmEndpointDto>("POST", () => "/org/llm-endpoints", (b) => b);
export const useDisableLlmEndpoint = () => useWrite<{ name: string }, LlmEndpointDto>("POST", () => "/org/llm-endpoints/disable", (b) => b);
export const useResidency = () => useGet<ResidencyDto>("residency", "/org/residency");
export const useSaveResidency = () => useWrite<{ region: string }, ResidencyDto>("PUT", () => "/org/residency", (b) => b);

// ---- Billing: BillingController (billing/*) ----
// Reads work while FEATURE_BILLING_ENABLED is off and say billingEnabled=false. Invoices, checkout and portal answer
// 404 feature_disabled while it is off, so the page never calls them then.
export const useSubscription = () => useGet<SubscriptionDto>("billing-subscription", "/billing/subscription");
export const usePlans = () => useGet<PlanDto[]>("billing-plans", "/billing/plans");
export const useUsage = () => useGet<UsageSummaryDto>("billing-usage", "/billing/usage");
export const useInvoices = (enabled: boolean) => useGet<InvoiceDto[]>("billing-invoices", "/billing/invoices", { enabled });
export const useCheckout = () => useWrite<{ planId: string }, RedirectUrlResponse>("POST", () => "/billing/checkout", (b) => b);
export const usePortal = () => useWrite<void, RedirectUrlResponse>("POST", () => "/billing/portal");

// ---- Notifications: NotificationsController (notifications/*) ----
export const useDestinations = () => useGet<NotificationDestinationDto[]>("destinations", "/notifications/destinations");
export const useDeliveries = () => useGet<NotificationDeliveryDto[]>("deliveries", "/notifications/deliveries?limit=50");
/** The response carries the signing secret ONCE (webhooks). The page copies it into state and calls reset(). */
export const useCreateDestination = () => useWrite<CreateDestinationRequest, CreatedDestinationResponse>("POST", () => "/notifications/destinations", (b) => b);
export const useUpdateDestination = () =>
  useWrite<{ id: string; enabled?: boolean; label?: string; eventKinds?: NotificationEventKind[] }, NotificationDestinationDto>(
    "PATCH",
    (b) => `/notifications/destinations/${enc(b.id)}`,
    (b) => ({ ...(b.enabled !== undefined ? { enabled: b.enabled } : {}), ...(b.label !== undefined ? { label: b.label } : {}), ...(b.eventKinds ? { eventKinds: b.eventKinds } : {}) }),
  );
export const useDeleteDestination = () => useWrite<string>("DELETE", (id) => `/notifications/destinations/${enc(id)}`);
export const useTestDestination = () => useWrite<string, { queued: true }>("POST", (id) => `/notifications/destinations/${enc(id)}/test`);
/** Answers { signingSecret } once. Same handling as create. */
export const useRotateDestinationSecret = () => useWrite<string, { signingSecret: string }>("POST", (id) => `/notifications/destinations/${enc(id)}/rotate-secret`);

// ---- Monitoring: MonitoringController (monitoring, monitoring/schedules/*) ----
export const useMonitoring = () => useGet<MonitoringOverviewDto>("monitoring", "/monitoring");
export const useCreateSchedule = () => useWrite<{ projectId: string; cron: string; profile: MonitoringProfile }, MonitoringScheduleDto>("POST", () => "/monitoring/schedules", (b) => b);
export const useUpdateSchedule = () =>
  useWrite<{ id: string; cron?: string; profile?: MonitoringProfile }, MonitoringScheduleDto>(
    "PATCH",
    (b) => `/monitoring/schedules/${enc(b.id)}`,
    (b) => ({ ...(b.cron !== undefined ? { cron: b.cron } : {}), ...(b.profile !== undefined ? { profile: b.profile } : {}) }),
  );
export const usePauseSchedule = () => useWrite<string, MonitoringScheduleDto>("POST", (id) => `/monitoring/schedules/${enc(id)}/pause`);
export const useResumeSchedule = () => useWrite<string, MonitoringScheduleDto>("POST", (id) => `/monitoring/schedules/${enc(id)}/resume`);
export const useDeleteSchedule = () => useWrite<string>("DELETE", (id) => `/monitoring/schedules/${enc(id)}`);

// ---- Support access: SupportAccessController (support-access/*), owner only ----
export const useSupportScopes = () => useGet<SupportScopesResponse>("support-scopes", "/support-access/scopes");
export const useSupportGrants = () => useGet<{ grants: SupportGrantDto[] }>("support-grants", "/support-access/grants");
export const useSupportActions = () => useGet<{ actions: SupportActionDto[] }>("support-actions", "/support-access/actions?limit=100");
export const useCreateSupportGrant = () => useWrite<CreateSupportGrantRequest, SupportGrantDto>("POST", () => "/support-access/grants", (b) => b);
export const useRevokeSupportGrant = () => useWrite<string>("DELETE", (id) => `/support-access/grants/${enc(id)}`);
