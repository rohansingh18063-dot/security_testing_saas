// Advisory modules 14 (business-logic hypotheses), 17 (backup evidence), 18 (privacy evidence). Phase 6, builder 6a.
//
// Honesty contract (Doc 03, Doc 12 Phase 6):
//  - An advisory module can NEVER output 'passed' without at least one evidence item. enforceAdvisoryOutcome() is
//    the single code gate; the DB CHECK advisory_no_pass_without_evidence (migration 0029) is the backstop.
//  - Module 14 only produces HYPOTHESES. They are never a failed check and never change a finding or its severity.
//  - Module 17/18 status is derived ONLY from evidence people supplied (and, for 18's inventory, static signals).
//  - Nothing here claims legal compliance. Wording that touches law is in LEGAL_REVIEW_WORDING and is marked
//    for legal review before launch.
import { z } from 'zod';
import type { CheckOutcome } from './outcome.js';

export const ADVISORY_MODULE_IDS = ['14', '17', '18'] as const;
export type AdvisoryModuleId = (typeof ADVISORY_MODULE_IDS)[number];

export function isAdvisoryModule(moduleId: string): moduleId is AdvisoryModuleId {
  return (ADVISORY_MODULE_IDS as readonly string[]).includes(moduleId);
}

/** Check ids (also used by checks-6a.ts). */
export const ADVISORY_CHECK_IDS = {
  hypotheses: 'business_logic_hypotheses',
  backupConfig: 'backup_config_evidence',
  backupRestoreTest: 'backup_restore_test_evidence',
  backupRtoRpo: 'backup_rto_rpo_documented',
  privacyInventory: 'privacy_data_flow_inventory',
  privacyAttestations: 'privacy_user_attestations',
} as const;

// ---------------------------------------------------------------- evidence checklist
export interface ChecklistSlot {
  moduleId: '17' | '18';
  /** Stored in advisory_evidence_items.item_key. */
  itemKey: string;
  label: string;
  help: string;
}

/** The checklist the UI renders. Slots, not requirements: the policy decides what blocks. */
export const EVIDENCE_CHECKLIST: readonly ChecklistSlot[] = [
  { moduleId: '17', itemKey: 'backup_config', label: 'Backups are configured', help: 'A link to the backup setting, schedule and retention (for example a screenshot or runbook page).' },
  { moduleId: '17', itemKey: 'backup_restore_test', label: 'A restore was tested', help: 'A log or report showing someone restored a backup and checked the data. Name the date of the test.' },
  { moduleId: '17', itemKey: 'backup_rto_rpo', label: 'Recovery time and data-loss targets are written down', help: 'A document that states how long recovery may take (RTO) and how much data may be lost (RPO).' },
  { moduleId: '18', itemKey: 'privacy_policy', label: 'Privacy policy is published', help: 'Link to the public privacy policy. We do not read it for legal meaning.' },
  { moduleId: '18', itemKey: 'privacy_retention', label: 'Data retention is decided', help: 'A statement or link describing how long each kind of personal data is kept.' },
  { moduleId: '18', itemKey: 'privacy_deletion', label: 'There is a way to delete or export a person\'s data', help: 'Describe or link the process a person uses to ask for deletion or a copy of their data.' },
  { moduleId: '18', itemKey: 'privacy_processors', label: 'Outside vendors that receive personal data are listed', help: 'List the vendors and the agreements you hold with them, if any.' },
] as const;

export const CHECKLIST_KEYS: Readonly<Record<string, ChecklistSlot>> = Object.fromEntries(
  EVIDENCE_CHECKLIST.map((s) => [s.itemKey, s]),
);

// -------------------------------------------------------------------- limits & wording
export const MAX_EVIDENCE_PER_SLOT = 20;
export const MAX_BUSINESS_RULES_CHARS = 20_000;
export const MAX_HYPOTHESES_PER_AUDIT = 200;
export const MAX_SIGNALS_PER_INGEST = 5_000;

/**
 * Customer-facing wording that touches privacy law. MARKED FOR LEGAL REVIEW: do not change meaning without counsel.
 * The product never says a project "complies", "is compliant" or "is GDPR/CCPA-ready".
 */
export const LEGAL_REVIEW_WORDING = {
  // TODO(legal review before launch): confirm every string in this object.
  privacyDisclaimer:
    'This page lists evidence for a human to review. It is not legal advice and it does not say whether you meet any privacy law. A qualified person must make that decision.',
  inventoryDisclaimer:
    'This inventory is built from patterns found in your code. It can miss data flows and can include false matches. It is a starting point for review, not a complete record of how personal data is handled.',
  attestationDisclaimer:
    'Attestations are statements you made. We store them and show them back; we have not verified them.',
  hypothesisDisclaimer:
    'These are hypotheses about how your business rules might be broken. Each one needs a person to review the cited code. None of them is a confirmed problem and none of them changes any finding.',
  backupDisclaimer:
    'Status here follows only the evidence you provide. We cannot see your backups, and evidence that is missing or past its expiry date is never counted as a pass.',
} as const;

// ---------------------------------------------------------------- shared small schemas
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const noControl = (s: string): boolean => !/[\u0000-\u001f\u007f]/.test(s);

export const AdvisoryIsoDateSchema = z
  .string()
  .regex(ISO_DATE)
  // Round trip: engines differ on whether '2026-02-31' parses (some roll it over to March), so compare the result.
  .refine((s) => {
    const t = Date.parse(`${s}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
  }, 'not a real date');

export const AdvisoryEvidenceRefSchema = z
  .object({
    file: z
      .string()
      .min(1)
      .max(500)
      .refine((f) => !f.includes('..') && noControl(f) && !f.startsWith('/'), 'unsafe path'),
    startLine: z.number().int().min(1),
    endLine: z.number().int().min(1),
    // sha256 of the cited lines. NEVER the snippet itself (it may hold a secret or personal data).
    snippetHash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict()
  .refine((e) => e.endLine >= e.startLine, 'endLine before startLine');
export type AdvisoryEvidenceRef = z.infer<typeof AdvisoryEvidenceRefSchema>;

// ------------------------------------------------------------ user evidence (module 17/18)
const SLOT_KEYS = EVIDENCE_CHECKLIST.map((s) => s.itemKey) as [string, ...string[]];

/**
 * POST /v1/advisory/evidence. 'file' is intentionally absent from the API enum until the upload route exists
 * (TODO(6a): file evidence needs an upload endpoint that sets object_key server-side; the DB already supports it).
 */
export const EvidenceCreateRequestSchema = z
  .object({
    projectId: z.string().uuid(),
    itemKey: z.enum(SLOT_KEYS),
    kind: z.enum(['link', 'attestation']),
    title: z.string().trim().min(1).max(200).refine(noControl),
    note: z.string().max(2000).optional(),
    linkUrl: z
      .string()
      .max(2000)
      .url()
      .refine((u) => u.startsWith('https://') && !/\s/.test(u) && noControl(u), 'https links only')
      .optional(),
    attestationText: z.string().trim().min(1).max(2000).optional(),
    ownerLabel: z.string().trim().min(1).max(120).refine(noControl),
    evidenceDate: AdvisoryIsoDateSchema,
    expiresAt: AdvisoryIsoDateSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === 'link' && !v.linkUrl) ctx.addIssue({ code: 'custom', message: 'linkUrl is required for a link', path: ['linkUrl'] });
    if (v.kind === 'link' && v.attestationText) ctx.addIssue({ code: 'custom', message: 'attestationText is not allowed for a link', path: ['attestationText'] });
    if (v.kind === 'attestation' && !v.attestationText) ctx.addIssue({ code: 'custom', message: 'attestationText is required', path: ['attestationText'] });
    if (v.kind === 'attestation' && v.linkUrl) ctx.addIssue({ code: 'custom', message: 'linkUrl is not allowed for an attestation', path: ['linkUrl'] });
    if (v.expiresAt < v.evidenceDate) ctx.addIssue({ code: 'custom', message: 'expiresAt is before evidenceDate', path: ['expiresAt'] });
  });
export type EvidenceCreateRequest = z.infer<typeof EvidenceCreateRequestSchema>;

export type EvidenceStatus = 'valid' | 'expired' | 'revoked';

export interface EvidenceItemDto {
  id: string;
  projectId: string;
  moduleId: '17' | '18';
  itemKey: string;
  kind: 'link' | 'file' | 'attestation';
  title: string;
  note: string | null;
  linkUrl: string | null;
  attestationText: string | null;
  ownerLabel: string;
  evidenceDate: string;
  expiresAt: string;
  createdAt: string;
  revokedAt: string | null;
  /** Evaluated when read, never stored. */
  status: EvidenceStatus;
  /** Always true: everything here is user-supplied and unverified by the product. */
  unverified: true;
}

/** Evidence status at `todayIso` (YYYY-MM-DD, UTC). Expiry day itself is still valid. */
export function evidenceStatus(e: { expiresAt: string; revokedAt: string | null }, todayIso: string): EvidenceStatus {
  if (e.revokedAt !== null) return 'revoked';
  return e.expiresAt < todayIso ? 'expired' : 'valid';
}

// --------------------------------------------------------------------- outcome derivation
export interface AdvisoryCheckVerdict {
  outcome: CheckOutcome;
  reasonCode: string;
  reason: string;
  /** Number of evidence items that justified the outcome. 0 unless outcome is 'passed'. */
  evidenceCount: number;
}

/**
 * THE gate: an advisory outcome of 'passed' with fewer than one evidence item is downgraded to 'not_assessed'.
 * Every advisory derivation goes through this. Pure.
 */
export function enforceAdvisoryOutcome(v: AdvisoryCheckVerdict): AdvisoryCheckVerdict {
  if (v.outcome === 'passed' && !(Number.isInteger(v.evidenceCount) && v.evidenceCount >= 1)) {
    return {
      outcome: 'not_assessed',
      reasonCode: 'no_evidence_items',
      reason: 'No evidence items were available, so this check cannot be shown as passed.',
      evidenceCount: 0,
    };
  }
  return v;
}

export interface EvidenceFact {
  itemKey: string;
  status: EvidenceStatus;
  /** 'user' = supplied by a person; 'static_scan' = found in code by the scanner. */
  source: 'user' | 'static_scan';
}

/**
 * Derives one evidence-slot check (modules 17 and 18) from provided evidence only.
 *  - at least one VALID item from an accepted source   -> passed ("evidence provided", never "verified")
 *  - items exist but all are expired/revoked           -> failed, reason 'evidence_expired' (stale evidence is a gap)
 *  - nothing at all                                    -> not_assessed 'no_evidence_supplied'
 * `acceptedSources` lets a check demand user evidence (restore test) rather than a static hint.
 */
export function deriveSlotCheck(
  facts: readonly EvidenceFact[],
  itemKeys: readonly string[],
  acceptedSources: readonly ('user' | 'static_scan')[],
  label: string,
): AdvisoryCheckVerdict {
  const relevant = facts.filter((f) => itemKeys.includes(f.itemKey) && acceptedSources.includes(f.source));
  const valid = relevant.filter((f) => f.status === 'valid');
  if (valid.length >= 1) {
    return enforceAdvisoryOutcome({
      outcome: 'passed',
      reasonCode: 'evidence_provided',
      reason: `${label}: evidence was provided and is current. This is not independent verification.`,
      evidenceCount: valid.length,
    });
  }
  if (relevant.length >= 1) {
    return {
      outcome: 'failed',
      reasonCode: 'evidence_expired',
      reason: `${label}: the only evidence is expired or withdrawn. Provide current evidence.`,
      evidenceCount: 0,
    };
  }
  return {
    outcome: 'not_assessed',
    reasonCode: 'no_evidence_supplied',
    reason: `${label}: no evidence was supplied, so this was not assessed.`,
    evidenceCount: 0,
  };
}

// --------------------------------------------------------------- module 14 hypotheses
export const HYPOTHESIS_CATEGORIES = [
  'webhook_signature',
  'webhook_idempotency',
  'client_side_price',
  'missing_ownership_check',
  'refund_or_credit_flow',
  'discount_or_coupon_flow',
  'business_rule_mismatch',
] as const;
export type HypothesisCategory = (typeof HYPOTHESIS_CATEGORIES)[number];

export const HypothesisInputSchema = z
  .object({
    title: z.string().trim().min(1).max(200).refine(noControl),
    description: z.string().trim().min(1).max(2000),
    category: z.enum(HYPOTHESIS_CATEGORIES),
    // At least one evidence reference: "AI findings without code evidence are discarded" (Doc 03).
    evidence: z.array(AdvisoryEvidenceRefSchema).min(1).max(20),
    confidence: z.enum(['low', 'medium']),
    origin: z.enum(['deterministic', 'ai_generated']),
    model: z.string().max(100).optional(),
    promptVersion: z.string().max(50).optional(),
  })
  // Strict on purpose: a model or scanner cannot smuggle 'severity', 'status' or 'outcome' through this schema.
  .strict()
  .superRefine((v, ctx) => {
    if (v.origin === 'ai_generated' && (!v.model || !v.promptVersion)) {
      ctx.addIssue({ code: 'custom', message: 'AI hypotheses must name model and promptVersion' });
    }
  });
export type HypothesisInput = z.infer<typeof HypothesisInputSchema>;

export interface HypothesisDto {
  id: string;
  auditId: string;
  title: string;
  description: string;
  category: HypothesisCategory;
  evidence: AdvisoryEvidenceRef[];
  classification: 'hypothesis';
  confidence: 'low' | 'medium';
  origin: 'deterministic' | 'ai_generated';
  /** Present (and equal to 'AI-generated') only when origin is ai_generated. */
  label: 'AI-generated' | null;
  needsHumanReview: true;
  reviewStatus: 'unreviewed' | 'confirmed' | 'dismissed';
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
}

export const HypothesisReviewRequestSchema = z
  .object({ decision: z.enum(['confirmed', 'dismissed']), note: z.string().trim().max(1000).optional() })
  .strict();
export type HypothesisReviewRequest = z.infer<typeof HypothesisReviewRequestSchema>;

export interface HypothesisFacts {
  total: number;
  unreviewed: number;
  confirmed: number;
  dismissed: number;
  /** Count of evidence references across all hypotheses. */
  evidenceCount: number;
}

/**
 * Module 14 check. NEVER 'failed' (hypotheses are not failures). 'passed' only when a person reviewed every
 * hypothesis and dismissed all of them, with at least one evidence item behind the review.
 * No hypotheses is NOT a pass: absence of a pattern match is not evidence that the business logic is right.
 */
export function deriveHypothesisCheck(f: HypothesisFacts): AdvisoryCheckVerdict {
  if (f.total === 0) {
    return {
      outcome: 'not_assessed',
      reasonCode: 'no_evidence_items',
      reason: 'No hypotheses were raised. That does not show your business rules are correct: this module only looks for known patterns.',
      evidenceCount: 0,
    };
  }
  if (f.unreviewed > 0) {
    return { outcome: 'not_assessed', reasonCode: 'needs_human_review', reason: `${f.unreviewed} hypothesis(es) still need a person to review the cited code.`, evidenceCount: 0 };
  }
  if (f.confirmed > 0) {
    return { outcome: 'not_assessed', reasonCode: 'human_confirmed_follow_up_needed', reason: `${f.confirmed} hypothesis(es) were confirmed by a person and need follow-up outside this module.`, evidenceCount: 0 };
  }
  return enforceAdvisoryOutcome({
    outcome: 'passed',
    reasonCode: 'all_hypotheses_dismissed_by_reviewer',
    reason: 'Every hypothesis was reviewed and dismissed by a person. This reflects that review only.',
    evidenceCount: f.evidenceCount,
  });
}

// ---------------------------------------------------------------- worker ingest (static signals)
export const SIGNAL_KIND_RE = /^[a-z0-9_]{1,64}$/;

export const AdvisorySignalSchema = z
  .object({
    kind: z.string().regex(SIGNAL_KIND_RE),
    category: z.string().regex(SIGNAL_KIND_RE),
    detail: z.string().max(100).regex(/^[A-Za-z0-9 ._:/-]*$/).optional(),
    evidence: AdvisoryEvidenceRefSchema,
  })
  .strict();
export type AdvisorySignal = z.infer<typeof AdvisorySignalSchema>;

/** POST /v1/internal/audits/:id/advisory (worker token scope 'audit'). */
export const AdvisoryIngestRequestSchema = z
  .object({
    moduleId: z.enum(ADVISORY_MODULE_IDS),
    signals: z.array(AdvisorySignalSchema).max(MAX_SIGNALS_PER_INGEST),
    hypotheses: z.array(HypothesisInputSchema).max(MAX_HYPOTHESES_PER_AUDIT),
    // True when the walk hit its file/size caps: "no signals" is then NOT proof of absence.
    truncated: z.boolean(),
  })
  .strict()
  .superRefine((v, ctx) => {
    // Only module 14 may carry hypotheses; static runners may never post AI-origin hypotheses (the API does).
    if (v.moduleId !== '14' && v.hypotheses.length > 0) ctx.addIssue({ code: 'custom', message: 'hypotheses are module 14 only' });
    if (v.hypotheses.some((h) => h.origin !== 'deterministic')) ctx.addIssue({ code: 'custom', message: 'worker hypotheses must be deterministic' });
  });
export type AdvisoryIngestRequest = z.infer<typeof AdvisoryIngestRequestSchema>;

// -------------------------------------------------------------------- overview DTO
export interface AdvisoryOverviewDto {
  projectId: string;
  /** Plain-language notes the page must show. */
  disclaimers: { backup: string; privacy: string; inventory: string; attestation: string; hypothesis: string };
  checklist: Array<ChecklistSlot & { items: EvidenceItemDto[]; slotStatus: 'evidence_current' | 'evidence_expired' | 'no_evidence' }>;
  businessRules: { version: number; rulesText: string; createdAt: string } | null;
  /** Latest audit with advisory data, if any. */
  latestAuditId: string | null;
  hypotheses: HypothesisDto[];
  privacySignals: Array<{ category: string; kind: string; detail: string | null; evidence: AdvisoryEvidenceRef }>;
  featureFlags: { aiAssistEnabled: boolean };
}
