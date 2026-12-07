import { z } from 'zod';

/**
 * Live-scan safety contract (Phase 5a, gate G5). Shared by the API (guard, controllers) and by the 5b live worker.
 * Nothing here performs a scan. FEATURE_LIVE_SCAN_ENABLED defaults to false.
 */

// ------------------------------------------------------------------ vocabulary
export const LIVE_TARGET_STATUSES = ['pending_verification', 'verified', 'expired', 'revoked', 'blocked'] as const;
export type LiveTargetStatus = (typeof LIVE_TARGET_STATUSES)[number];

export const OWNERSHIP_METHODS = ['dns_txt', 'well_known_file'] as const;
export type OwnershipMethod = (typeof OWNERSHIP_METHODS)[number];

export const LIVE_RUN_KINDS = ['lighthouse', 'load', 'zap_baseline'] as const;
export type LiveRunKind = (typeof LIVE_RUN_KINDS)[number];

export const LIVE_LEASE_STATUSES = ['authorized', 'running', 'finished', 'killed', 'expired', 'failed'] as const;
export type LiveLeaseStatus = (typeof LIVE_LEASE_STATUSES)[number];

export const LIVE_STOP_REASONS = [
  'completed',
  'kill_switch_global',
  'kill_switch_org',
  'target_revoked',
  'verification_expired',
  'cap_exceeded',
  'duration_exceeded',
  'heartbeat_lost',
  'worker_error',
  'flag_disabled',
  'opt_in_withdrawn',
] as const;
export type LiveStopReason = (typeof LIVE_STOP_REASONS)[number];

/**
 * Why a live action was refused. Fixed codes: the UI maps each to plain-language copy and the audit trail stores
 * the code only. Order matters for readers: the first failing check wins in LiveGuardService.
 */
export const LIVE_REFUSAL_REASONS = [
  'feature_disabled', // FEATURE_LIVE_SCAN_ENABLED is not 'true'
  'global_kill_switch', // platform-wide stop is on
  'org_kill_switch', // this organisation's stop is on
  'org_not_opted_in', // an owner has not enabled live scanning for the org
  'g5_not_acknowledged', // no recorded acknowledgement of the CURRENT G5 text
  'target_not_found',
  'target_not_verified', // pending, expired, revoked or blocked
  'verification_expired', // verified once, but the re-verify TTL has passed
  'target_address_forbidden', // resolves to a private/loopback/link-local/metadata/internal address
  'target_name_forbidden', // hostname itself is internal (localhost, .local, .internal, ...)
  'dns_unresolvable',
  'caps_exceeded', // requested load is above the effective caps
  'concurrency_limit', // too many active runs for the org or the target
  'cooldown_active', // minimum gap between runs on one target not yet elapsed
  'frequency_limit', // too many runs per day for the org or target
  'run_kind_not_allowed',
] as const;
export type LiveRefusalReason = (typeof LIVE_REFUSAL_REASONS)[number];

/** Plain-language copy for each refusal (UI text only, rendered as text). No internal detail, no remote content. */
export const LIVE_REFUSAL_COPY: Readonly<Record<LiveRefusalReason, string>> = Object.freeze({
  feature_disabled: 'Live scanning is switched off on this platform right now.',
  global_kill_switch: 'Live scanning has been stopped platform-wide. Nothing will run until it is switched back on.',
  org_kill_switch: 'Your organisation switched live scanning off with the stop button. Turn it back on to run again.',
  org_not_opted_in: 'Live scanning is not enabled for your organisation. An owner has to turn it on first.',
  g5_not_acknowledged: 'An owner has not yet confirmed the live-scanning terms for your organisation.',
  target_not_found: 'That site is not on your list.',
  target_not_verified: 'We have not confirmed that you own this site yet, so nothing was sent to it.',
  verification_expired: 'Your proof of ownership for this site has expired. Check it again to keep scanning.',
  target_address_forbidden: 'This site points to an address we never scan (private, internal or cloud-metadata).',
  target_name_forbidden: 'This name looks like an internal or private address, which we never scan.',
  dns_unresolvable: 'We could not look this site up in DNS.',
  caps_exceeded: 'The requested load is above what is allowed for this site.',
  concurrency_limit: 'Too many live runs are already active. Wait for one to finish.',
  cooldown_active: 'This site was scanned very recently. Please wait a few minutes before the next run.',
  frequency_limit: 'The daily limit of live runs for this site or organisation has been reached.',
  run_kind_not_allowed: 'This kind of run needs ownership proven with a file on the site, not only a DNS record.',
});

// ---------------------------------------------------------------------- caps
export interface LiveCaps {
  /** Requests per second the worker may generate against the target. */
  maxRps: number;
  /** Concurrent virtual users / connections. */
  maxConcurrentUsers: number;
  /** Wall-clock limit for one run. */
  maxDurationSeconds: number;
  /** Total requests for one run. */
  maxTotalRequests: number;
}

/**
 * PLATFORM HARD CEILINGS. No org or target override, plan, flag or request can exceed these; the effective caps
 * are always min(requested, target override, org override, default-for-kind, HARD). Conservative on purpose for a
 * first release; raising them is a code change plus a legal re-check, never a settings change.
 * TODO(owner): confirm numbers against plan definitions (docs/OWNER-DECISIONS.md) before G5 sign-off.
 */
export const LIVE_HARD_CAPS: Readonly<LiveCaps> = Object.freeze({
  maxRps: 20,
  maxConcurrentUsers: 10,
  maxDurationSeconds: 300,
  maxTotalRequests: 5000,
});

/** Defaults per run kind (also the ceiling for that kind). Page-load tools need far less than a load test. */
export const LIVE_KIND_CAPS: Readonly<Record<LiveRunKind, Readonly<LiveCaps>>> = Object.freeze({
  lighthouse: Object.freeze({ maxRps: 2, maxConcurrentUsers: 1, maxDurationSeconds: 120, maxTotalRequests: 100 }),
  zap_baseline: Object.freeze({ maxRps: 5, maxConcurrentUsers: 2, maxDurationSeconds: 300, maxTotalRequests: 1000 }),
  load: Object.freeze({ maxRps: 10, maxConcurrentUsers: 5, maxDurationSeconds: 180, maxTotalRequests: 2000 }),
});

/** Abuse controls (counts per window are enforced from live_run_leases, so they survive restarts). */
export const LIVE_ABUSE_LIMITS = Object.freeze({
  /** Active (authorized|running) leases at once, per org and per target. */
  maxConcurrentRunsPerOrg: 2,
  maxConcurrentRunsPerTarget: 1,
  /** Minimum gap between the START of two runs on the same target. */
  cooldownSecondsPerTarget: 300,
  /** Runs authorised in a rolling 24h window. */
  maxRunsPerTargetPerDay: 12,
  maxRunsPerOrgPerDay: 40,
  /** Ownership-check attempts per target per hour (stops the verifier being used as a probe). */
  maxVerificationAttemptsPerTargetPerHour: 10,
});

/** Worker must POST a heartbeat at least this often; the lease dies after LIVE_HEARTBEAT_MISS_LIMIT misses. */
export const LIVE_HEARTBEAT_SECONDS = 5;
export const LIVE_HEARTBEAT_MISS_LIMIT = 3;
/** Extra seconds past maxDurationSeconds before a lease is hard-expired. */
export const LIVE_LEASE_GRACE_SECONDS = 30;

// ----------------------------------------------------------------- ownership
/** How long a successful verification is trusted. After this the target needs re-verification. */
export const LIVE_VERIFICATION_TTL_DAYS = 30;
/** DNS TXT: name `_audit-verify.<host>`, value `audit-verify=<token>`. */
export const DNS_CHALLENGE_LABEL = '_audit-verify';
export const DNS_CHALLENGE_VALUE_PREFIX = 'audit-verify=';
/** Well-known file: GET <scheme>://<host>[:port]/.well-known/audit-verify.txt, body is exactly the token. */
export const WELL_KNOWN_CHALLENGE_PATH = '/.well-known/audit-verify.txt';
export const WELL_KNOWN_MAX_BODY_BYTES = 256;
/** Redirects while verifying or scanning: none across hosts/IPs; at most this many same-origin hops. */
export const LIVE_MAX_REDIRECTS = 3;

// ----------------------------------------------------------- G5 acknowledgement
/** Bump when the text below changes: old acknowledgements then stop counting. */
export const G5_ACK_VERSION = '2026-12-v1';
/**
 * The exact text the owner agrees to. Stored as sha256 with the ack. Plain language, no legal claims about what is
 * lawful: TODO(legal) counsel must approve this wording before FEATURE_LIVE_SCAN_ENABLED is ever turned on.
 */
export const G5_ACK_TEXT =
  'I confirm that I own or am authorised to test every site I add. I understand live scans send real traffic ' +
  'to those sites, that they can be slow or disruptive if the site is fragile, and that I am responsible for ' +
  'telling my hosting provider if they require notice. I accept the caps and the kill switch, and I will not ' +
  'add a site I do not control.';

// ------------------------------------------------------------------- schemas
const hostLike = z
  .string()
  .trim()
  .min(4)
  .max(2048); // a full URL is accepted here; the server parses it and keeps only scheme, host and port.

export const CreateLiveTargetRequestSchema = z
  .object({
    baseUrl: hostLike,
    projectId: z.string().uuid().optional(),
  })
  .strict();
export type CreateLiveTargetRequest = z.infer<typeof CreateLiveTargetRequestSchema>;

export const VerifyLiveTargetRequestSchema = z.object({ method: z.enum(OWNERSHIP_METHODS) }).strict();
export type VerifyLiveTargetRequest = z.infer<typeof VerifyLiveTargetRequestSchema>;

const capsPartial = z
  .object({
    maxRps: z.number().int().min(1).max(LIVE_HARD_CAPS.maxRps),
    maxConcurrentUsers: z.number().int().min(1).max(LIVE_HARD_CAPS.maxConcurrentUsers),
    maxDurationSeconds: z.number().int().min(5).max(LIVE_HARD_CAPS.maxDurationSeconds),
    maxTotalRequests: z.number().int().min(1).max(LIVE_HARD_CAPS.maxTotalRequests),
  })
  .partial()
  .strict();
export const UpdateLiveCapsRequestSchema = z.object({ caps: capsPartial }).strict();
export type UpdateLiveCapsRequest = z.infer<typeof UpdateLiveCapsRequestSchema>;

/** Opt-in needs the ack to be sent with the CURRENT version AND text hash so a stale browser tab cannot ack old text. */
export const LiveOptInRequestSchema = z
  .object({
    enabled: z.boolean(),
    ackVersion: z.string().max(40).optional(),
    ackConfirmed: z.boolean().optional(),
  })
  .strict();
export type LiveOptInRequest = z.infer<typeof LiveOptInRequestSchema>;

export const OrgKillSwitchRequestSchema = z
  .object({ active: z.boolean(), reason: z.string().trim().max(500).optional() })
  .strict();
export type OrgKillSwitchRequest = z.infer<typeof OrgKillSwitchRequestSchema>;

export const GlobalKillSwitchRequestSchema = z
  .object({ active: z.boolean(), reason: z.string().trim().min(5).max(500) })
  .strict();
export type GlobalKillSwitchRequest = z.infer<typeof GlobalKillSwitchRequestSchema>;

// Internal (worker token scope 'live'). The org comes from the TOKEN, never from the body.
export const LiveAuthorizeRequestSchema = z
  .object({
    targetId: z.string().uuid(),
    runKind: z.enum(LIVE_RUN_KINDS),
    auditId: z.string().uuid().optional(),
    requested: z
      .object({
        maxRps: z.number().int().min(1).max(1000),
        maxConcurrentUsers: z.number().int().min(1).max(1000),
        maxDurationSeconds: z.number().int().min(1).max(86_400),
        maxTotalRequests: z.number().int().min(1).max(10_000_000),
      })
      .partial()
      .strict()
      .optional(),
  })
  .strict();
export type LiveAuthorizeRequest = z.infer<typeof LiveAuthorizeRequestSchema>;

export const LiveHeartbeatRequestSchema = z
  .object({
    leaseId: z.string().uuid(),
    /** Cumulative requests sent so far. The API compares it with the lease cap and may answer stop. */
    requestsMade: z.number().int().min(0).max(100_000_000),
    phase: z.enum(['starting', 'running', 'finishing']).default('running'),
  })
  .strict();
export type LiveHeartbeatRequest = z.infer<typeof LiveHeartbeatRequestSchema>;

export const LiveFinishRequestSchema = z
  .object({
    leaseId: z.string().uuid(),
    requestsMade: z.number().int().min(0).max(100_000_000),
    outcome: z.enum(['completed', 'worker_error']),
  })
  .strict();
export type LiveFinishRequest = z.infer<typeof LiveFinishRequestSchema>;

// ------------------------------------------------------------------- results
export type LiveAuthorizeResponse =
  | {
      decision: 'allow';
      leaseId: string;
      /** The worker MUST connect to this IP (Host header and SNI stay the target host) and nothing else. */
      pinnedIp: string;
      scheme: 'https' | 'http';
      host: string;
      port: number;
      caps: LiveCaps;
      /** Hard stop instant (ISO). */
      leaseExpiresAt: string;
      heartbeatSeconds: number;
    }
  | { decision: 'refuse'; reason: LiveRefusalReason };

export interface LiveHeartbeatResponse {
  /** true = stop sending traffic NOW and call finish. Fail closed: no heartbeat answer also means stop. */
  stop: boolean;
  reason?: LiveStopReason;
}

export interface LiveTargetDto {
  id: string;
  projectId: string | null;
  scheme: 'https' | 'http';
  host: string;
  port: number;
  /** 'expired' is reported when verification_expires_at has passed even if the stored status is still 'verified'. */
  status: LiveTargetStatus;
  verifiedMethod: OwnershipMethod | null;
  verifiedAt: string | null;
  verificationExpiresAt: string | null;
  lastAttemptAt: string | null;
  blockedReason: string | null;
  caps: LiveCaps;
  createdAt: string;
}

/** What the owner must publish. The token is a challenge, not a credential, and is shown on the target page. */
export interface LiveChallengeDto {
  targetId: string;
  dnsTxt: { name: string; value: string };
  wellKnownFile: { url: string; body: string };
}

export interface LiveSettingsDto {
  /** false unless the platform flag is on: the UI says so plainly and disables every live control. */
  featureEnabled: boolean;
  optedIn: boolean;
  gateAcknowledged: boolean;
  ackVersion: string;
  ackText: string;
  orgKillActive: boolean;
  globalKillActive: boolean;
}

export interface LiveAuditEntryDto {
  id: string;
  action: string;
  outcome: 'allowed' | 'refused' | 'info';
  reasonCode: string | null;
  host: string | null;
  actorType: 'user' | 'worker' | 'system';
  actorUserId: string | null;
  createdAt: string;
}
