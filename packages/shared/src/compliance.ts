/**
 * Phase 7d shared contract: SOC 2 READINESS evidence, public status page, consent-based support access.
 *
 * WORDING RULE (legal): nothing in this file or anything built on it may say or imply that the product is
 * "SOC 2 compliant", "certified" or "attested". It describes readiness work: which controls have evidence on file,
 * which do not. No SOC 2 report exists until an independent auditor issues one.
 *
 * Barrel: the integrator adds `export * from './compliance';` to packages/shared/src/index.ts.
 */
import { z } from 'zod';

/* ----------------------------------------------------------------------------------------------- shared text */

/** Shown wherever a readiness list or gap assessment is displayed or exported. */
export const COMPLIANCE_DISCLAIMER =
  'This is a readiness checklist for internal use. It is not a SOC 2 report, an attestation or a certification, ' +
  'and it does not say that any control is operating effectively. Only an independent auditor can do that.';

/**
 * Cheap guard for free text that staff type into public or semi-public records (status posts, evidence notes).
 * It is NOT a secret scanner; it only refuses the obvious shapes so a pasted credential never lands in a record.
 * All patterns are deliberately simple and anchored on well-known prefixes.
 */
const SECRET_LIKE: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, // GitHub tokens
  /\bsk-[A-Za-z0-9_-]{20,}\b/, // common API-key prefix
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/, // Slack
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/, // JWT
  /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S{8,}/i,
];
export function looksLikeSecret(text: string): boolean {
  return SECRET_LIKE.some((re) => re.test(text));
}
/** zod refinement helper: a text field that must not look like a credential. */
const noSecret = (s: z.ZodString) =>
  s.refine((v) => !looksLikeSecret(v), { message: 'looks like a credential; remove it and store a reference instead' });

const StaffLabel = z.string().regex(/^[A-Za-z0-9_.@-]{1,64}$/);

/* ----------------------------------------------------------------------------- SOC 2 readiness: catalogue */

export const COMPLIANCE_CATALOGUE_VERSION = '2026-12-01.1';

export const EVIDENCE_KINDS = [
  'audit_log_export',
  'access_review',
  'change_record',
  'restore_test',
  'policy_document',
  'training_record',
  'vendor_review',
  'incident_record',
  'pentest_report',
  'config_snapshot',
  'other',
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export type ComplianceControl = {
  /** Our own stable id (e.g. AC-01). Not an AICPA id. */
  id: string;
  /**
   * Trust Services Criteria this control is intended to help with, e.g. 'CC6.1'.
   * TODO(verify with the auditor): criteria numbers are from the 2017 TSC as the author remembers them; the auditor
   * owns the final mapping. Treat as a starting point, not as a statement of coverage.
   */
  criteria: string[];
  title: string;
  /** What we are trying to be able to show. Plain language. */
  description: string;
  /** What the product itself can produce for this control (null = nothing yet; a manual process is needed). */
  productEvidence: string | null;
  /** Evidence kinds that count for this control. */
  kinds: EvidenceKind[];
  /** Evidence older than this (collected_at, or valid_until if earlier) is reported as stale. */
  maxAgeDays: number;
};

/**
 * The catalogue. Control ids are validated against this list by the API. Adding or changing a control means bumping
 * COMPLIANCE_CATALOGUE_VERSION. Frequencies are our own targets, not requirements from any standard.
 */
export const COMPLIANCE_CATALOGUE: readonly ComplianceControl[] = [
  { id: 'AC-01', criteria: ['CC6.1', 'CC6.2'], title: 'User access is granted by approval and removed on exit',
    description: 'Staff and customer-user accounts are created through an approved request and removed or disabled when no longer needed.',
    productEvidence: 'Audit log export of member added/removed events (Settings, Audit log, CSV).', kinds: ['audit_log_export', 'access_review'], maxAgeDays: 100 },
  { id: 'AC-02', criteria: ['CC6.2', 'CC6.3'], title: 'Periodic access review of production and admin access',
    description: 'A named owner reviews who has production, database and admin access at least quarterly and records the outcome.',
    productEvidence: null, kinds: ['access_review'], maxAgeDays: 100 },
  { id: 'AC-03', criteria: ['CC6.1'], title: 'Strong authentication for staff',
    description: 'Multi-factor authentication is required for staff accounts on systems that can reach production or customer data.',
    productEvidence: null, kinds: ['config_snapshot', 'policy_document'], maxAgeDays: 190 },
  { id: 'AC-04', criteria: ['CC6.1', 'C1.1'], title: 'Customer data is isolated between tenants',
    description: 'Row-level security on every tenant table, enforced and tested.',
    productEvidence: 'Tenant-isolation test matrix result from CI (docs/10).', kinds: ['config_snapshot', 'other'], maxAgeDays: 40 },
  { id: 'AC-05', criteria: ['CC6.1', 'CC6.3'], title: 'Support access to customer data is consent-based and logged',
    description: 'Staff can see customer data only through a time-limited, scoped, revocable customer grant, and every use is logged.',
    productEvidence: 'Support access actions list and the customer audit log (support_access.* entries).', kinds: ['audit_log_export', 'config_snapshot'], maxAgeDays: 100 },
  { id: 'CM-01', criteria: ['CC8.1'], title: 'Changes are reviewed and recorded before release',
    description: 'Each production change has a recorded review and approval, and can be traced to a commit.',
    productEvidence: null, kinds: ['change_record'], maxAgeDays: 100 },
  { id: 'CM-02', criteria: ['CC8.1', 'CC7.1'], title: 'Automated checks gate releases',
    description: 'Tests, linting, dependency and secret scans run in CI and a failing check blocks release.',
    productEvidence: 'CI run history and branch protection settings.', kinds: ['config_snapshot', 'change_record'], maxAgeDays: 190 },
  { id: 'LM-01', criteria: ['CC7.2'], title: 'Security-relevant events are logged and kept',
    description: 'Sign-ins, permission changes, data export and deletion, support access and remediation approvals are recorded in an append-only log.',
    productEvidence: 'Audit log export (append-only table audit_log).', kinds: ['audit_log_export', 'config_snapshot'], maxAgeDays: 100 },
  { id: 'LM-02', criteria: ['CC7.2', 'CC7.3'], title: 'Alerts are monitored and triaged',
    description: 'Security and availability alerts reach a named on-call person and are triaged and recorded.',
    productEvidence: null, kinds: ['config_snapshot', 'incident_record'], maxAgeDays: 100 },
  { id: 'IR-01', criteria: ['CC7.3', 'CC7.4'], title: 'Incident response plan exists and is exercised',
    description: 'A written incident process with roles and customer-notification steps, exercised at least once a year (for example a tabletop).',
    productEvidence: null, kinds: ['policy_document', 'incident_record'], maxAgeDays: 380 },
  { id: 'IR-02', criteria: ['CC7.4', 'CC2.3'], title: 'Incidents are communicated to customers',
    description: 'A public status page and a security contact exist, and incidents are posted with plain updates.',
    productEvidence: 'Public status page incident history (/status).', kinds: ['incident_record', 'config_snapshot'], maxAgeDays: 190 },
  { id: 'BR-01', criteria: ['A1.2', 'CC7.5'], title: 'Backups run and are monitored',
    description: 'Database and object-storage backups are automatic and failures are alerted.',
    productEvidence: null, kinds: ['config_snapshot'], maxAgeDays: 100 },
  { id: 'BR-02', criteria: ['A1.3', 'CC7.5'], title: 'Restore is tested',
    description: 'A restore from backup is performed at least once a year (target: each quarter) and the result is recorded.',
    productEvidence: null, kinds: ['restore_test'], maxAgeDays: 380 },
  { id: 'RM-01', criteria: ['CC3.2', 'CC9.1'], title: 'Risk assessment and threat model are kept current',
    description: 'The threat model (docs/05) and risk register are reviewed at least yearly and after major changes.',
    productEvidence: 'docs/05 threat model with review date.', kinds: ['policy_document'], maxAgeDays: 380 },
  { id: 'VM-01', criteria: ['CC9.2'], title: 'Vendors and sub-processors are reviewed',
    description: 'Each sub-processor (cloud, LLM providers, GitHub) has a recorded review of its security terms; the list is current.',
    productEvidence: null, kinds: ['vendor_review'], maxAgeDays: 380 },
  { id: 'SD-01', criteria: ['CC8.1', 'CC6.8'], title: 'Independent security testing is done and findings are closed',
    description: 'An independent penetration test (and the sandbox escape test) is completed and findings are tracked to closure.',
    productEvidence: null, kinds: ['pentest_report'], maxAgeDays: 380 },
  { id: 'SD-02', criteria: ['CC7.1'], title: 'Vulnerabilities in our own dependencies are tracked',
    description: 'Dependency and container scans run on our own code and critical findings are fixed within a target time.',
    productEvidence: 'Our own audit runs against this repository.', kinds: ['config_snapshot', 'change_record'], maxAgeDays: 100 },
  { id: 'CF-01', criteria: ['C1.1', 'C1.2'], title: 'Customer data is deleted on request and on schedule',
    description: 'Retention and deletion jobs run and deletion records exist for customer-requested deletion.',
    productEvidence: 'Retention sweep records and deletion audit log entries.', kinds: ['audit_log_export', 'config_snapshot'], maxAgeDays: 190 },
  { id: 'CF-02', criteria: ['C1.1', 'CC6.7'], title: 'Data is encrypted in transit and at rest',
    description: 'TLS for all external connections; encryption at rest for database and object storage.',
    productEvidence: null, kinds: ['config_snapshot'], maxAgeDays: 190 },
  { id: 'HR-01', criteria: ['CC1.4', 'CC2.2'], title: 'Staff security awareness training',
    description: 'Everyone with access completes security training on joining and at least yearly.',
    productEvidence: null, kinds: ['training_record'], maxAgeDays: 380 },
  { id: 'PO-01', criteria: ['CC5.3', 'CC2.2'], title: 'Security policies are written, approved and reviewed',
    description: 'Information-security, acceptable-use and data-handling policies are approved by management and reviewed yearly.',
    productEvidence: null, kinds: ['policy_document'], maxAgeDays: 380 },
];

export function findControl(id: string): ComplianceControl | undefined {
  return COMPLIANCE_CATALOGUE.find((c) => c.id === id);
}

/* ----------------------------------------------------------------------------- SOC 2 readiness: evidence */

export const CreateEvidenceRequestSchema = z
  .object({
    controlId: z.string().regex(/^[A-Z]{2,4}-[0-9]{2}$/),
    kind: z.enum(EVIDENCE_KINDS),
    title: noSecret(z.string().min(3).max(200)),
    description: noSecret(z.string().max(1000)).optional(),
    owner: z.string().min(2).max(80),
    collectedAt: z.string().datetime({ offset: true }),
    validUntil: z.string().datetime({ offset: true }).optional(),
    /** Where the artifact is kept. A reference only; the artifact itself is never uploaded here. */
    locationRef: noSecret(z.string().min(3).max(500)),
    /** Set when this record corrects or replaces an earlier one (records are never edited). */
    supersedesId: z.string().uuid().optional(),
  })
  .strict();
export type CreateEvidenceRequest = z.infer<typeof CreateEvidenceRequestSchema>;

export type ComplianceEvidenceDto = {
  id: string;
  controlId: string;
  kind: EvidenceKind;
  title: string;
  description: string | null;
  owner: string;
  collectedAt: string;
  validUntil: string | null;
  locationRef: string;
  supersedesId: string | null;
  recordedBy: string;
  createdAt: string;
};

/* ------------------------------------------------------------------ customer-side (per organisation) readiness */

/** Shown in the customer readiness summary and at the top of every downloaded report. */
export const NOT_ATTESTED_STATEMENT =
  'NOT SOC 2 attested. This is a customer readiness checklist, not a SOC 2 report, attestation or certification. ' +
  'Entries marked customer-attested were recorded by your own organisation and have not been checked by us or by an auditor.';

/** Caps for customer-recorded evidence (the artifact itself is never uploaded: a link and a short note only). */
export const ORG_EVIDENCE_LIMITS = { titleMax: 200, noteMax: 1000, linkMax: 500, perOrgMax: 500 } as const;

/** Per-organisation readiness. 'met' needs at least one current evidence record; there is no other way to reach it. */
export type OrgReadiness = 'met' | 'not_met' | 'not_assessed';

export const CreateOrgEvidenceRequestSchema = z
  .object({
    controlId: z.string().regex(/^[A-Z]{2,4}-[0-9]{2}$/),
    kind: z.enum(EVIDENCE_KINDS),
    title: noSecret(z.string().min(3).max(ORG_EVIDENCE_LIMITS.titleMax)),
    /** Optional short note. Plain text. */
    note: noSecret(z.string().max(ORG_EVIDENCE_LIMITS.noteMax)).optional(),
    /** Required: an https link to where the evidence is kept. No credentials in the URL. */
    link: noSecret(z.string().min(8).max(ORG_EVIDENCE_LIMITS.linkMax)).refine(
      (v) => {
        try {
          const u = new URL(v);
          return u.protocol === 'https:' && !u.username && !u.password;
        } catch {
          return false;
        }
      },
      { message: 'must be an https link without a user name or password' },
    ),
    collectedAt: z.string().datetime({ offset: true }),
    validUntil: z.string().datetime({ offset: true }).optional(),
    supersedesId: z.string().uuid().optional(),
  })
  .strict();
export type CreateOrgEvidenceRequest = z.infer<typeof CreateOrgEvidenceRequestSchema>;

export type OrgEvidenceDto = {
  id: string;
  controlId: string;
  kind: EvidenceKind;
  title: string;
  note: string | null;
  link: string;
  collectedAt: string;
  validUntil: string | null;
  supersedesId: string | null;
  /** Always 'customer_attested': recorded by this organisation, not verified by us or an auditor. */
  attestation: 'customer_attested';
  createdAt: string;
};

export type OrgControlState = {
  control: ComplianceControl;
  readiness: OrgReadiness;
  /** Always 'customer_attested' when readiness is 'met' or 'not_met' from evidence; null when not assessed. */
  basis: 'customer_attested' | null;
  latestEvidenceId: string | null;
  staleAfter: string | null;
  nextStep: string;
};

export type OrgReadinessSummary = {
  catalogueVersion: string;
  generatedAt: string;
  statement: string;
  counts: { total: number; met: number; notMet: number; notAssessed: number };
};

/* --------------------------------------------------------------------------- SOC 2 readiness: gap assessment */

/**
 * Per-control state. There is deliberately NO 'compliant' / 'passed' value:
 *  - evidence_current : at least one non-superseded record of an accepted kind is within its age limit.
 *  - evidence_stale   : evidence exists but is older than the limit (or past valid_until).
 *  - no_evidence      : nothing on file. This is a GAP, and also shown as not assessed, never as fine.
 * 'evidence_current' means "a record exists and is recent", not "the control works".
 */
export type GapStatus = 'evidence_current' | 'evidence_stale' | 'no_evidence';

export type GapRow = {
  controlId: string;
  title: string;
  criteria: string[];
  status: GapStatus;
  /** Newest relevant evidence, if any. */
  latestEvidenceId: string | null;
  latestCollectedAt: string | null;
  /** Date after which current evidence becomes stale; null when there is none. */
  staleAfter: string | null;
  owner: string | null;
  /** Plain-language next action. */
  nextStep: string;
};

export type GapAssessment = {
  catalogueVersion: string;
  generatedAt: string;
  disclaimer: string;
  summary: { total: number; evidenceCurrent: number; evidenceStale: number; noEvidence: number };
  rows: GapRow[];
};

/* ------------------------------------------------------------------------------------------- status page */

export const STATUS_IMPACTS = ['maintenance', 'degraded', 'partial_outage', 'major_outage'] as const;
export type StatusImpact = (typeof STATUS_IMPACTS)[number];
export const INCIDENT_STATES = ['investigating', 'identified', 'monitoring', 'resolved'] as const;
export type IncidentState = (typeof INCIDENT_STATES)[number];

/**
 * Component state shown to the public. 'operational' means "no open incident is posted for it", NOT "we measured it".
 * The status page is updated by hand; the UI says so.
 */
export type ComponentState = 'operational' | StatusImpact;

export type PublicStatusComponent = { key: string; name: string; description: string; state: ComponentState };
export type PublicIncidentUpdate = { status: IncidentState; body: string; postedAt: string };
export type PublicIncident = {
  id: string;
  title: string;
  impact: StatusImpact;
  status: IncidentState;
  componentKeys: string[];
  startedAt: string;
  resolvedAt: string | null;
  updates: PublicIncidentUpdate[];
};
export type PublicStatusDto = {
  generatedAt: string;
  components: PublicStatusComponent[];
  openIncidents: PublicIncident[];
  /** Resolved incidents from the last 90 days, newest first. */
  recentIncidents: PublicIncident[];
};

export const PostIncidentRequestSchema = z
  .object({
    title: noSecret(z.string().min(3).max(140)),
    impact: z.enum(STATUS_IMPACTS),
    componentKeys: z.array(z.string().regex(/^[a-z0-9_-]{2,40}$/)).min(1).max(10),
    status: z.enum(['investigating', 'identified', 'monitoring']).default('investigating'),
    body: noSecret(z.string().min(1).max(2000)),
  })
  .strict();
export type PostIncidentRequest = z.infer<typeof PostIncidentRequestSchema>;

export const PostIncidentUpdateRequestSchema = z
  .object({ status: z.enum(INCIDENT_STATES), body: noSecret(z.string().min(1).max(2000)) })
  .strict();
export type PostIncidentUpdateRequest = z.infer<typeof PostIncidentUpdateRequestSchema>;

/* ------------------------------------------------------------------------------------------ support access */

/**
 * Scopes a customer can grant. There is NO scope for source code, secret values, or report bodies:
 * support staff cannot be given them through this feature.
 */
export const SUPPORT_SCOPES = ['audit_metadata', 'findings_metadata', 'audit_log_read', 'configuration_read'] as const;
export type SupportScope = (typeof SUPPORT_SCOPES)[number];

/** Plain-language label and what it does and does NOT include (shown to the customer before they grant). */
export const SUPPORT_SCOPE_INFO: Record<SupportScope, { label: string; includes: string; excludes: string }> = {
  audit_metadata: {
    label: 'Audit run details',
    includes: 'When audits ran, which modules, how long, and whether they finished or failed.',
    excludes: 'Your code, findings text and reports.',
  },
  findings_metadata: {
    label: 'Finding counts and states',
    includes: 'How many findings exist per module, severity and status.',
    excludes: 'Finding descriptions, file paths, code snippets and any secret values.',
  },
  audit_log_read: {
    label: 'Your audit log (summary)',
    includes: 'Which actions happened and when.',
    excludes: 'IP addresses, browser details and the extra data stored with entries.',
  },
  configuration_read: {
    label: 'Organisation settings',
    includes: 'Plan, retention period, enabled features and integration status.',
    excludes: 'Tokens, keys and member email addresses.',
  },
};

export const SUPPORT_GRANT_MAX_HOURS = 168; // 7 days, also enforced by a CHECK in 0034
export const SUPPORT_GRANT_DEFAULT_HOURS = 24;

export const CreateSupportGrantRequestSchema = z
  .object({
    scopes: z.array(z.enum(SUPPORT_SCOPES)).min(1).max(SUPPORT_SCOPES.length),
    hours: z.number().int().min(1).max(SUPPORT_GRANT_MAX_HOURS).default(SUPPORT_GRANT_DEFAULT_HOURS),
    reason: z.string().min(10).max(500),
    ticketRef: z.string().min(1).max(64).optional(),
    /** Optional: restrict to one named staff member. */
    staffId: StaffLabel.optional(),
  })
  .strict();
export type CreateSupportGrantRequest = z.infer<typeof CreateSupportGrantRequestSchema>;

export type SupportGrantState = 'active' | 'expired' | 'revoked';
export type SupportGrantDto = {
  id: string;
  scopes: SupportScope[];
  reason: string;
  ticketRef: string | null;
  staffId: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  state: SupportGrantState;
};
export type SupportActionDto = {
  id: string;
  grantId: string | null;
  staffId: string;
  scope: string;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: 'allowed' | 'denied';
  denialReason: string | null;
  createdAt: string;
};

/** Staff-side request: read a customer's audit-log summary through a grant. */
export const StaffReadAuditLogRequestSchema = z
  .object({ orgId: z.string().uuid(), limit: z.number().int().min(1).max(500).default(100) })
  .strict();
export type StaffReadAuditLogRequest = z.infer<typeof StaffReadAuditLogRequestSchema>;
