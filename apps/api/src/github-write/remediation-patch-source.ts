import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { SNAPSHOT_FILE_SOURCE } from '../remediation/snapshot-file-source';
import type { SnapshotFileSource } from '../remediation/snapshot-file-source';
import { applyDiff, parseUnifiedDiff } from '../remediation/unified-diff';
import type {
  ApprovedPatch,
  ApprovedPatchSource,
  PatchVerification,
  PrOutcome,
  RemediationStateSink as RemediationStateSinkPort,
} from './approved-patch.port';

/**
 * Adapter between 4b (remediation_patches, migration 0024) and 4c (approved-patch.port.ts).
 * - RemediationPatchSource implements APPROVED_PATCH_SOURCE: read-only, runs on the caller's tenant client.
 * - RemediationStateSink implements REMEDIATION_STATE_SINK: writes only remediation_events rows. It NEVER touches
 *   patch state or finding status (a merge is "awaiting re-scan", never "resolved").
 * Wiring (GithubWriteModule providers): { provide: APPROVED_PATCH_SOURCE, useClass: RemediationPatchSource },
 * { provide: REMEDIATION_STATE_SINK, useClass: RemediationStateSink }, plus SNAPSHOT_FILE_SOURCE must be available
 * (provide TarSnapshotFileSource here, or export the token from RemediationModule). See integration/4c-github-write.md.
 */

const MAX_DIFF_BYTES = 200_000;
const MAX_FILES = 20;
const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';
const SHA40 = /^[0-9a-f]{40}$/;

interface PatchRow {
  id: string;
  project_id: string;
  finding_id: string;
  snapshot_id: string;
  origin: 'template' | 'ai';
  state: string;
  diff: string;
  rationale: string;
  requires_extra_path_ack: boolean;
}

/** Pure: applies the diff over base contents and returns the port's file list (upsert only in v1). */
export async function buildPatchFiles(
  diff: string,
  read: (path: string) => Promise<string | null>,
): Promise<ApprovedPatch['files']> {
  const parsed = parseUnifiedDiff(diff, { maxBytes: MAX_DIFF_BYTES, maxFiles: MAX_FILES });
  const applied = await applyDiff(parsed, read);
  const files: ApprovedPatch['files'] = [];
  for (const [path, { after }] of applied) files.push({ path, action: 'upsert', content: after });
  return files;
}

/** Pure: maps the latest 4b verification outcome to the port's honest 3-state value. */
export function mapVerification(outcome: string | null, testsStatus: string | null): PatchVerification {
  if (outcome === null) return { status: 'not_run', summary: null };
  if (outcome === 'verified') return { status: 'verified', summary: 'Re-scan clean and tests passed in the sandbox.' };
  if (outcome === 'error') return { status: 'not_run', summary: 'The last verification could not complete.' };
  return {
    status: 'not_verified',
    summary: `Last verification: ${outcome.replace(/_/g, ' ')}${testsStatus ? `; tests ${testsStatus.replace(/_/g, ' ')}` : ''}.`,
  };
}

@Injectable()
export class RemediationPatchSource implements ApprovedPatchSource {
  constructor(@Inject(SNAPSHOT_FILE_SOURCE) private readonly files: SnapshotFileSource) {}

  async load(client: PoolClient, orgId: string, patchId: string): Promise<ApprovedPatch | null> {
    const p = (
      await client.query<PatchRow>(
        `SELECT id, project_id, finding_id, snapshot_id, origin, state, diff, rationale, requires_extra_path_ack
           FROM remediation_patches WHERE id = $1 AND org_id = $2`,
        [patchId, orgId],
      )
    ).rows[0];
    if (!p) return null;

    const f = (
      await client.query<{ rule_id: string | null; file_path: string | null; line: number | null; fingerprint: string }>(
        'SELECT rule_id, file_path, line, fingerprint FROM findings WHERE id = $1 AND org_id = $2',
        [p.finding_id, orgId],
      )
    ).rows[0];
    const snap = (
      await client.query<{ commit_sha: string | null }>('SELECT commit_sha FROM snapshots WHERE id = $1 AND org_id = $2', [
        p.snapshot_id,
        orgId,
      ])
    ).rows[0];
    // A patch built from a ZIP upload has no audited commit: delivery cannot branch from it. Return an invalid sha so
    // the guard refuses it (never guess a commit).
    const baseCommitSha = snap?.commit_sha && SHA40.test(snap.commit_sha) ? snap.commit_sha : '';

    const appr = (
      await client.query<{ approved_by: string; created_at: Date }>(
        `SELECT approved_by, created_at FROM remediation_approvals WHERE patch_id = $1 AND org_id = $2 AND decision = 'approved'`,
        [patchId, orgId],
      )
    ).rows[0];
    let approval: ApprovedPatch['approval'] = null;
    if (appr) {
      const u = (await client.query<{ email: string }>('SELECT email FROM auth_get_user_public($1)', [appr.approved_by])).rows[0];
      // Local part only: the approver name lands in the customer's repo history, so keep the domain out.
      const displayName = ((u?.email ?? 'approver').split('@')[0] ?? 'approver').slice(0, 64);
      approval = { userId: appr.approved_by, displayName, approvedAt: new Date(appr.created_at).toISOString() };
    }

    const ver = (
      await client.query<{ outcome: string; tests_status: string }>(
        `SELECT outcome, tests_status FROM remediation_verifications WHERE patch_id = $1 AND org_id = $2 ORDER BY created_at DESC LIMIT 1`,
        [patchId, orgId],
      )
    ).rows[0];

    // Only compute the file list when it can matter; a non-approved patch is refused by the guard anyway.
    let files: ApprovedPatch['files'] = [];
    if (p.state === 'approved') {
      const paths = parseUnifiedDiff(p.diff, { maxBytes: MAX_DIFF_BYTES, maxFiles: MAX_FILES }).map((d) => d.newPath);
      const base = await this.files.readFiles(orgId, p.snapshot_id, paths);
      files = await buildPatchFiles(p.diff, async (path) => base.get(path) ?? null);
    }

    return {
      patchId: p.id,
      projectId: p.project_id,
      findingIds: [p.finding_id],
      status: p.state,
      origin: p.origin,
      baseCommitSha,
      files,
      touchesCiPaths: p.requires_extra_path_ack,
      approval,
      rationale: p.rationale || null,
      findings: [{ findingId: p.finding_id, ruleId: f?.rule_id ?? null }],
      // Findings hold no snippet text: the fingerprint (sha256 hex) stands in as the opaque evidence hash.
      evidence:
        f?.file_path != null
          ? [
              {
                file: f.file_path,
                startLine: f.line ?? 1,
                endLine: f.line ?? 1,
                snippetHash: /^[0-9a-f]{64}$/.test(f.fingerprint)
                  ? f.fingerprint
                  : createHash('sha256').update(f.fingerprint).digest('hex'),
              },
            ]
          : [],
      verification: mapVerification(ver?.outcome ?? null, ver?.tests_status ?? null),
    };
  }
}

@Injectable()
export class RemediationStateSink implements RemediationStateSinkPort {
  async onPrOutcome(
    client: PoolClient,
    p: { orgId: string; patchId: string; findingIds: string[]; outcome: PrOutcome; mergeCommitSha: string | null },
  ): Promise<void> {
    const type =
      p.outcome === 'merged' ? 'pr_merged_awaiting_rescan' : p.outcome === 'reopened' ? 'pr_reopened' : 'pr_closed_unmerged';
    await this.event(client, p.orgId, p.patchId, type, { findingIds: p.findingIds, mergeCommitSha: p.mergeCommitSha });
  }

  async onDelivery(
    client: PoolClient,
    p: { orgId: string; patchId: string; status: 'pr_open' | 'failed'; prNumber: number | null },
  ): Promise<void> {
    await this.event(client, p.orgId, p.patchId, p.status === 'pr_open' ? 'pr_opened' : 'pr_delivery_failed', {
      prNumber: p.prNumber,
    });
  }

  private async event(client: PoolClient, orgId: string, patchId: string, type: string, detail: Record<string, unknown>): Promise<void> {
    await client.query(
      `INSERT INTO remediation_events (org_id, patch_id, event_type, actor_user_id, detail) VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [orgId, patchId, type, SYSTEM_USER_ID, JSON.stringify(detail)],
    );
  }
}
