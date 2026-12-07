import type { PoolClient } from 'pg';
import type { WritePatchOrigin as PatchOrigin } from '@audit/shared';

/**
 * PORTS this module needs from the remediation builder (4b, migration 0024). This module does not know 4b's table
 * names: 4b provides one class for each token and the integrator wires them in the Nest module (see
 * integration/4c-github-write.md). Keeping the seam narrow means 4c cannot read or change anything about a patch
 * except what is declared here.
 */

/** One file of the patch AFTER the diff has been applied to the audited commit (4b applied and validated it). */
export interface PatchFile {
  /** Repo-relative POSIX path. Re-validated here (write-guards.ts); 4b's validation is not trusted. */
  path: string;
  /** 'delete' removes the file; 'upsert' creates or replaces it with `content`. */
  action: 'upsert' | 'delete';
  /** Full new UTF-8 text content (upsert only). Binary patches are not supported in v1: 4b must refuse them. */
  content?: string;
  /** Git file mode for new files; existing files keep their mode. Only regular files are allowed. */
  mode?: '100644' | '100755';
}

/** Evidence pointer. By contract (AiAnnotationDto) there is NO snippet text here, only a hash. */
export interface PatchEvidenceRef {
  file: string;
  startLine: number;
  endLine: number;
  snippetHash: string;
}

/** What 4b says about the verification state of this patch when delivery is requested. Never claims more than it is. */
export type PatchVerification = { status: 'not_run' | 'not_verified' | 'verified'; summary: string | null };

/**
 * Everything delivery needs about an approved patch. `approval` is the RECORDED human approval (4b's approvals table).
 * `status` must be exactly 'approved': drafts, rejected, already-delivered and superseded patches are refused.
 */
export interface ApprovedPatch {
  patchId: string;
  projectId: string;
  findingIds: string[];
  status: 'approved' | string; // anything but 'approved' is refused by the guard; string keeps 4b's wider enum assignable
  origin: PatchOrigin;
  /** The audited commit the patch applies to (40 hex). The branch starts here, NOT at the current head. */
  baseCommitSha: string;
  files: PatchFile[];
  /** True when 4b detected files under CI/workflow config; delivery then needs the extra confirmation from the user. */
  touchesCiPaths: boolean;
  approval: { userId: string; displayName: string; approvedAt: string } | null;
  /** Short rationale text (may be AI text when origin = 'ai'). Untrusted: sanitised before it reaches the PR body. */
  rationale: string | null;
  /** Rule ids per finding for the PR body ('secrets.aws-key' style). Untrusted text, sanitised. */
  findings: { findingId: string; ruleId: string | null }[];
  evidence: PatchEvidenceRef[];
  verification: PatchVerification;
}

/** Injection token for the provider that loads an approved patch inside the caller's tenant transaction. */
export const APPROVED_PATCH_SOURCE = Symbol('APPROVED_PATCH_SOURCE');

export interface ApprovedPatchSource {
  /**
   * Loads the patch for this org. MUST run on the given withTenant client (RLS) and return null when it does not exist
   * in this org. MUST NOT throw for 'not approved': return it with its real status and let the guard refuse.
   */
  load(client: PoolClient, orgId: string, patchId: string): Promise<ApprovedPatch | null>;
}

/** What happened to the PR, handed to 4b so it can move the remediation state. */
export type PrOutcome = 'merged' | 'closed_unmerged' | 'reopened';

export const REMEDIATION_STATE_SINK = Symbol('REMEDIATION_STATE_SINK');

export interface RemediationStateSink {
  /**
   * Called inside the same withTenant transaction as the PR history insert. 4b records e.g. 'fix_merged_awaiting_rescan'.
   * Contract: a merge must NEVER mark a finding resolved. Only a re-scan by the deterministic engine may do that
   * (docs/08 7.1 rule 5). Implementations that set a finding status here are a bug in 4b.
   */
  onPrOutcome(
    client: PoolClient,
    p: { orgId: string; patchId: string; findingIds: string[]; outcome: PrOutcome; mergeCommitSha: string | null },
  ): Promise<void>;
  /** Called when delivery itself succeeds ('pr_open') or fails, so the patch can show 'delivered' in 4b's UI. */
  onDelivery(client: PoolClient, p: { orgId: string; patchId: string; status: 'pr_open' | 'failed'; prNumber: number | null }): Promise<void>;
}
