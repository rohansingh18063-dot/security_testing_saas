// Pure rules for the enterprise settings pages. No React, no network, so they are easy to test.
// Validation here mirrors the shared schemas the API uses; it is a convenience, the API is the authority.
import {
  BYOK_REF_RE,
  LLM_ENDPOINT_NAME_RE,
  MFA_GRACE_DAYS_MAX,
  MICROS_PER_CENT,
  NOTIFICATION_EVENT_KINDS,
  RoleNameSchema,
  SUPPORT_GRANT_MAX_HOURS,
  normalizeDomain,
  validateSchedule,
} from "@audit/shared";
import type { MonitoringSkipReason, NotificationEventKind } from "@audit/shared";
import type { PermissionDef, SsoConfigDto, SsoFormState } from "./types";

/** Phrases the user must type before a dangerous action. Compared exactly (outer spaces ignored). */
export const CONFIRM = {
  ssoEnforce: "ENFORCE SSO",
  ssoRemove: "REMOVE SSO",
  mfaEnforce: "ENFORCE MFA",
  residency: "CHANGE REGION",
  roleDelete: "DELETE ROLE",
  memberOwnerChange: "CHANGE OWNER",
  memberRemove: "REMOVE MEMBER",
  byokRevoke: "REVOKE KEY",
  destinationDelete: "DELETE DESTINATION",
  secretRotate: "ROTATE SECRET",
  scheduleDelete: "DELETE SCHEDULE",
  supportRevoke: "REVOKE ACCESS",
} as const;

export function isConfirmed(typed: string, phrase: string): boolean {
  return typed.trim() === phrase;
}

/**
 * Removes anything that looks like a secret from an API object before it can reach state or the
 * DOM. A key containing "secret", "password" or "privatekey" is dropped unless its value is a
 * boolean (flags such as `hasClientSecret` are fine). Defence in depth: the API never sends them.
 * Used on GET responses only; the one-time signing secret comes from a create/rotate response.
 */
export function stripSecretFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripSecretFields(v)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lower = k.toLowerCase().replace(/[_-]/g, "");
      const secretish = lower.includes("secret") || lower.includes("password") || lower.includes("privatekey");
      if (secretish && typeof v !== "boolean") continue;
      out[k] = stripSecretFields(v);
    }
    return out as T;
  }
  return value;
}

// ---- error classification (duck-typed on ApiError so this file stays free of imports from the network layer) ----
function parts(e: unknown): { status: number | null; code: string | null } {
  const err = e as { status?: unknown; code?: unknown } | null;
  if (!err || typeof err !== "object") return { status: null, code: null };
  return { status: typeof err.status === "number" ? err.status : null, code: typeof err.code === "string" ? err.code : null };
}
/** 503 ai_disabled: FEATURE_AI_ENABLED is off (BYOK and self-hosted endpoint routes sit behind it). */
export function isAiDisabledError(e: unknown): boolean {
  const { status, code } = parts(e);
  return status === 503 && code === "ai_disabled";
}
/** 404 feature_disabled (billing provider routes) or 404 notifications_not_configured. */
export function isFeatureOffError(e: unknown): boolean {
  const { status, code } = parts(e);
  return status === 404 && (code === "feature_disabled" || code === "notifications_not_configured");
}
/** 403: the signed-in person lacks the role or permission. */
export function isForbiddenError(e: unknown): boolean {
  return parts(e).status === 403;
}

/** UI hint only. The server re-checks every request. Unknown (not loaded) counts as "no". */
export function hasPermission(perms: readonly string[] | undefined, id: string): boolean {
  return perms?.includes(id) ?? false;
}

// ---- SSO ----
export interface SsoFormErrors {
  issuer?: string;
  clientId?: string;
  clientSecret?: string;
  allowedDomains?: string;
}

export function emptySsoForm(): SsoFormState {
  return { issuer: "", clientId: "", clientSecret: "", allowedDomainsText: "", jitEnabled: true, acceptIdpMfa: false, enabled: false };
}
export function ssoFormFromDto(c: SsoConfigDto): SsoFormState {
  return {
    issuer: c.issuer ?? "",
    clientId: c.clientId ?? "",
    clientSecret: "",
    allowedDomainsText: c.allowedDomains.join("\n"),
    jitEnabled: c.jitEnabled,
    acceptIdpMfa: c.acceptIdpMfa,
    enabled: c.enabled,
  };
}

/** Splits on commas, spaces and newlines, normalises each, removes duplicates. */
export function parseAllowedDomains(text: string): { ok: true; domains: string[] } | { ok: false; error: string } {
  const raw = text.split(/[\s,;]+/).filter((s) => s.length > 0);
  if (raw.length === 0) return { ok: false, error: "List at least one email domain, for example example.com." };
  if (raw.length > 20) return { ok: false, error: "List at most 20 domains." };
  const out: string[] = [];
  for (const r of raw) {
    const d = normalizeDomain(r);
    if (!d) return { ok: false, error: `"${r.slice(0, 60)}" is not a valid domain name. Use a plain name such as example.com.` };
    if (!out.includes(d)) out.push(d);
  }
  return { ok: true, domains: out };
}

/** `saved` is the stored config (null when none). The API only keeps the old secret when issuer and client ID are unchanged. */
export function validateSso(f: SsoFormState, saved: Pick<SsoConfigDto, "hasClientSecret" | "issuer" | "clientId"> | null): SsoFormErrors {
  const errors: SsoFormErrors = {};
  const issuer = f.issuer.trim();
  try {
    const u = new URL(issuer);
    if (u.protocol !== "https:") errors.issuer = "The issuer address must start with https://";
  } catch {
    errors.issuer = "Enter the issuer address from your identity provider, for example https://login.example.com";
  }
  if (issuer.length > 300) errors.issuer = "The issuer address is too long.";
  if (f.clientId.trim().length === 0) errors.clientId = "Enter the client ID from your identity provider.";
  const identityChanged = !saved || saved.issuer !== issuer || saved.clientId !== f.clientId.trim();
  if (f.clientSecret.length === 0 && (!saved?.hasClientSecret || identityChanged)) {
    errors.clientSecret = saved?.hasClientSecret
      ? "You changed the issuer or client ID, so enter the client secret again."
      : "Enter the client secret. It is stored encrypted and never shown again.";
  }
  const d = parseAllowedDomains(f.allowedDomainsText);
  if (!d.ok) errors.allowedDomains = d.error;
  return errors;
}

/** Enforcement needs a saved, enabled config and a real test sign-in (verifiedAt), so nobody locks themselves out blind. */
export function canEnforceSso(c: Pick<SsoConfigDto, "configured" | "enabled" | "verifiedAt" | "enforceSso">): boolean {
  return c.configured && c.enabled && c.verifiedAt !== null && !c.enforceSso;
}

// ---- MFA ----
export function validateGraceDays(raw: string): { ok: true; value: number } | { ok: false; error: string } {
  const msg = `Enter a whole number of days from 0 to ${MFA_GRACE_DAYS_MAX}.`;
  if (!/^\d{1,3}$/.test(raw.trim())) return { ok: false, error: msg };
  const n = Number(raw);
  return n > MFA_GRACE_DAYS_MAX ? { ok: false, error: msg } : { ok: true, value: n };
}
export const MFA_STATUS_TEXT: Record<string, string> = {
  not_required: "Your organisation does not require two-factor sign-in.",
  satisfied: "Your account has two-factor sign-in on.",
  in_grace: "Your organisation requires two-factor sign-in and you have not turned it on yet. You can still sign in for now.",
  blocked: "Your organisation requires two-factor sign-in and you have not turned it on. Turn it on to keep signing in.",
};

// ---- Roles ----
/** Permissions the actor may put in a role: not owner-only and held by the actor. */
export function grantablePermissionIds(catalogue: readonly PermissionDef[], actorPermissions: readonly string[]): Set<string> {
  const held = new Set(actorPermissions);
  return new Set(catalogue.filter((p) => !p.ownerOnly && held.has(p.id)).map((p) => p.id));
}
export function validateRoleDraft(d: { name: string; description: string; permissions: readonly string[] }, catalogue: readonly PermissionDef[]): string | null {
  const name = RoleNameSchema.safeParse(d.name);
  if (!name.success) return "Give the role a name of 2 to 40 characters. Use letters, numbers, spaces and . _ - ( ) & / only.";
  if (d.description.trim().length > 200) return "Keep the description under 200 characters.";
  if (d.permissions.length === 0) return "Choose at least one permission.";
  const byId = new Map(catalogue.map((p) => [p.id, p]));
  for (const id of d.permissions) {
    const def = byId.get(id);
    if (!def) return "One of the chosen permissions is not in the list. Reload the page.";
    if (def.ownerOnly) return "Owner-only permissions cannot be put in a custom role.";
  }
  return null;
}
export function groupPermissions(catalogue: readonly PermissionDef[]): { group: string; items: PermissionDef[] }[] {
  const map = new Map<string, PermissionDef[]>();
  for (const p of catalogue) map.set(p.group, [...(map.get(p.group) ?? []), p]);
  return [...map.entries()].map(([group, items]) => ({ group, items }));
}
/** Select value for a member: "owner", "member" (default role) or "member:<customRoleId>". */
export function memberRoleValue(m: { baseRole: "owner" | "member"; customRoleId: string | null }): string {
  return m.baseRole === "owner" ? "owner" : m.customRoleId ? `member:${m.customRoleId}` : "member";
}
export function parseMemberRoleValue(v: string): { baseRole: "owner" | "member"; customRoleId: string | null } | null {
  if (v === "owner") return { baseRole: "owner", customRoleId: null };
  if (v === "member") return { baseRole: "member", customRoleId: null };
  const m = /^member:([0-9a-fA-F-]{36})$/.exec(v);
  return m ? { baseRole: "member", customRoleId: m[1]! } : null;
}

// ---- BYOK keys and endpoints ----
const BYOK_SECRET_RE = /^[\x21-\x7e]{8,512}$/;
export function validateByokDraft(d: { ref: string; secret: string }): { ref?: string; secret?: string } {
  const e: { ref?: string; secret?: string } = {};
  if (!BYOK_REF_RE.test(d.ref.trim())) e.ref = "Use a name like ref:acme/anthropic-key (lower case letters, numbers, . _ / -).";
  if (!BYOK_SECRET_RE.test(d.secret)) e.secret = "The key must be 8 to 512 visible characters with no spaces.";
  return e;
}
export function validateEndpointDraft(d: { name: string; baseUrl: string; model: string }): { name?: string; baseUrl?: string; model?: string } {
  const e: { name?: string; baseUrl?: string; model?: string } = {};
  if (!LLM_ENDPOINT_NAME_RE.test(d.name.trim())) e.name = "Use 2 to 63 characters: a-z, 0-9, dot, dash, underscore, starting with a letter or number.";
  try {
    const u = new URL(d.baseUrl.trim());
    if (u.protocol !== "https:") e.baseUrl = "The address must start with https://";
    else if (u.username || u.password || u.search || u.hash) e.baseUrl = "The address cannot contain a username, password, query or fragment.";
  } catch {
    e.baseUrl = "Enter a full address such as https://llm.example.com/v1";
  }
  if (d.model.trim().length === 0 || d.model.length > 200) e.model = "Enter the model name.";
  return e;
}

// ---- Notifications ----
/** Client-side hint only. The API re-validates and rejects private, metadata and localhost targets. */
export function validateWebhookUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return "Enter a full address, for example https://hooks.example.com/audit";
  }
  if (u.protocol !== "https:") return "Webhook addresses must start with https://";
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h === "[::1]") {
    return "Private and local addresses are not allowed.";
  }
  return null;
}
export function validateEmailAddress(raw: string): string | null {
  const v = raw.trim();
  return v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : "Enter a full email address.";
}
export function validateDestinationDraft(d: { kind: "webhook" | "email"; label: string; target: string; eventKinds: readonly string[] }): string | null {
  if (d.label.trim().length < 1 || d.label.trim().length > 80) return "Give it a name of 1 to 80 characters.";
  const t = d.kind === "webhook" ? validateWebhookUrl(d.target) : validateEmailAddress(d.target);
  if (t) return t;
  if (d.eventKinds.length === 0) return "Choose at least one event.";
  return null;
}
export const EVENT_LABEL: Record<NotificationEventKind, string> = {
  "audit.finished": "An audit finished",
  "regression.detected": "A finding came back after being fixed",
  "finding.critical_new": "A new critical finding appeared",
  "test.ping": "Test message",
};
/** Events a customer can subscribe to (the test ping is sent by the Send test button, not subscribed). */
export const SUBSCRIBABLE_EVENTS: readonly NotificationEventKind[] = NOTIFICATION_EVENT_KINDS.filter((k) => k !== "test.ping");
export const DISABLED_REASON_TEXT: Record<string, string> = {
  manual: "Turned off by an owner",
  too_many_failures: "Turned off automatically after repeated delivery failures",
  unsafe_target: "Turned off because the address is not allowed",
};
export const DELIVERY_ERROR_TEXT: Record<string, string> = {
  http_4xx: "The receiver rejected the message",
  http_5xx: "The receiver had a server error",
  timeout: "The receiver did not answer in time",
  network: "The receiver could not be reached",
  blocked_target: "The address is not allowed",
  not_configured: "Not available on this deployment",
  unverified_destination: "The email address is not verified, so nothing was sent",
  destination_disabled: "The destination was turned off",
  decrypt_failed: "The saved signing secret could not be read. Rotate it.",
  unsafe_payload: "The message was held back by a safety check",
};

// ---- Monitoring ----
export const SKIP_REASON_TEXT: Record<MonitoringSkipReason, string> = {
  paused: "The schedule was paused",
  monthly_run_limit: "The monthly run limit was reached",
  previous_run_in_progress: "The previous run was still going",
  no_snapshot: "The project has no stored code to scan",
  project_missing: "The project no longer exists",
  feature_disabled: "Monitoring was switched off",
  start_failed: "The audit could not be started",
};
export const CRON_PRESETS: readonly { label: string; cron: string }[] = [
  { label: "Every day at 03:00 UTC", cron: "0 3 * * *" },
  { label: "Every Monday at 03:00 UTC", cron: "0 3 * * 1" },
  { label: "First day of the month at 03:00 UTC", cron: "0 3 1 * *" },
];
/** Same pure check the API runs. `minIntervalMin` comes from the overview limits. */
export function validateCron(cron: string, minIntervalMin: number, now: Date = new Date()): string | null {
  const r = validateSchedule(cron.trim(), minIntervalMin, now);
  return r.ok ? null : `${r.reason.charAt(0).toUpperCase()}${r.reason.slice(1)}.`;
}

// ---- Support access ----
const STAFF_LABEL_RE = /^[A-Za-z0-9_.@-]{1,64}$/;
export function validateGrantDraft(d: { scopes: readonly string[]; hoursRaw: string; reason: string; ticketRef: string; staffId: string }): string | null {
  if (d.scopes.length === 0) return "Choose at least one thing support may look at.";
  if (d.reason.trim().length < 10) return "Say why support needs access, in at least 10 characters.";
  if (d.reason.length > 500) return "Keep the reason under 500 characters.";
  if (!/^\d{1,3}$/.test(d.hoursRaw.trim())) return `Enter a whole number of hours from 1 to ${SUPPORT_GRANT_MAX_HOURS}.`;
  const h = Number(d.hoursRaw);
  if (h < 1 || h > SUPPORT_GRANT_MAX_HOURS) return `Enter a whole number of hours from 1 to ${SUPPORT_GRANT_MAX_HOURS}.`;
  if (d.ticketRef.trim().length > 64) return "Keep the ticket reference under 64 characters.";
  if (d.staffId.trim() && !STAFF_LABEL_RE.test(d.staffId.trim())) return "The staff name may use letters, numbers and _ . @ - only.";
  return null;
}

// ---- Formatting ----
export function formatMoney(cents: number, currency = "USD"): string {
  const code = /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : "USD";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${code}`;
  }
}
/** LLM cost is metered in micro-dollars (1 cent = 10,000 micros). */
export function formatMicros(micros: number): string {
  return formatMoney(micros / MICROS_PER_CENT, "USD");
}
/** Only plain https links from the API are rendered as links. */
export function safeHttpsUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    return new URL(u).protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}
