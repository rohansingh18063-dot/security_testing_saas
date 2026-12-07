import { Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  canTransitionFinding,
  computeSeverity,
  fingerprintFinding,
  standardsForCwe,
  type Confidence,
  type FindingStatus,
  type Severity,
} from '@audit/shared';

export interface PromotionContext {
  client: PoolClient;
  orgId: string;
  auditId: string;
  projectId: string;
}

export interface PromotionStats {
  created: number;
  updated: number;
  reopened: number;
  acceptanceExpired: number;
  resolved: number;
  occurrences: number;
}

interface AuditFindingRow {
  id: string;
  module_id: string;
  scanner: string;
  scanner_version: string;
  rule_id: string;
  title: string;
  description: string | null;
  severity: Severity;
  confidence: Confidence;
  file_path: string | null;
  line: number | null;
  cwe: string[] | null;
  package_ecosystem: string | null;
  package_name: string | null;
  installed_version: string | null;
  fixed_version: string | null;
  cvss_score: string | number | null;
}

interface PromotedItem {
  row: AuditFindingRow;
  fingerprint: string;
  severity: Severity;
  basisJson: string;
  standardsJson: string;
  cweJson: string;
}

interface ExistingRow {
  id: string;
  fingerprint: string;
  status: string;
}

const PAGE = 1000; // audit_findings rows read per page
const CHUNK = 200; // rows per upsert statement
const RESOLVE_CHUNK = 500;
const RESOLVABLE = ['open', 'acknowledged', 'reopened'] as const;

/**
 * Turns the append-only audit_findings of one audit into the long-lived findings of the project
 * (docs/03 section 0, contract 3). Runs inside the finish transaction on ctx.client, already scoped
 * to the tenant by RLS. Rules:
 * - new fingerprint -> open; verified_resolved seen again -> reopened (+1 reopen_count, event);
 * - every audit_findings row becomes one occurrence (unique per finding and audit);
 * - only modules with audit_modules.status = 'completed' in this audit may resolve findings; a module
 *   that was not_assessed / error / not_applicable / skipped never resolves anything;
 * - accepted_risk findings whose accepted_until has passed are reopened.
 * Idempotent: a retry of the same audit finds every occurrence and status already in place.
 * All SQL uses bound parameters only (arrays are expanded with unnest, no string-built values).
 * Logs counts only, never finding or package data.
 *
 * Each statement starts with a short comment tag (promo:...) so tests and slow-query logs can tell them apart.
 */
@Injectable()
export class PromotionService {
  private readonly logger = new Logger(PromotionService.name);

  async promote(ctx: PromotionContext): Promise<PromotionStats> {
    const { client, auditId } = ctx;
    const stats: PromotionStats = { created: 0, updated: 0, reopened: 0, acceptanceExpired: 0, resolved: 0, occurrences: 0 };

    // detected_at is stable across retries once the audit has a finished_at.
    const meta = await client.query<{ detected_at: Date }>(
      `/* promo:audit */ SELECT coalesce(finished_at, now()) AS detected_at FROM audits WHERE id = $1::uuid`,
      [auditId],
    );
    if (meta.rows.length === 0) return stats; // audit not visible: nothing to promote
    const detectedAt = meta.rows[0]!.detected_at;

    stats.acceptanceExpired = await this.expireAcceptedRisks(ctx);

    // Position of a finding among rows sharing module, rule, file and package. The fingerprint excludes
    // the line number, so this index keeps two matches of one rule in one file apart across line shifts.
    const counters = new Map<string, number>();
    for (let offset = 0; ; offset += PAGE) {
      const page = await client.query<AuditFindingRow>(
        `/* promo:load */ SELECT id, module_id, scanner, scanner_version, rule_id, title, description, severity,
                confidence, file_path, line, cwe, package_ecosystem, package_name, installed_version,
                fixed_version, cvss_score
           FROM audit_findings
          WHERE audit_id = $1::uuid
          ORDER BY module_id, rule_id, file_path NULLS FIRST, package_ecosystem NULLS FIRST,
                   package_name NULLS FIRST, installed_version NULLS FIRST, line NULLS FIRST, id
          LIMIT ${PAGE} OFFSET $2::int`,
        [auditId, offset],
      );
      const items = page.rows.map((row) => this.prepare(row, counters));
      for (let i = 0; i < items.length; i += CHUNK) {
        await this.upsertChunk(ctx, items.slice(i, i + CHUNK), detectedAt, stats);
      }
      if (page.rows.length < PAGE) break;
    }

    stats.resolved = await this.resolveAbsent(ctx);
    this.logger.log(
      `promotion audit=${auditId} created=${stats.created} updated=${stats.updated} reopened=${stats.reopened} ` +
        `expired=${stats.acceptanceExpired} resolved=${stats.resolved} occurrences=${stats.occurrences}`,
    );
    return stats;
  }

  private prepare(row: AuditFindingRow, counters: Map<string, number>): PromotedItem {
    const pkg = row.package_name && row.package_ecosystem ? { ecosystem: row.package_ecosystem, name: row.package_name } : null;
    const groupKey = JSON.stringify([row.module_id, row.rule_id, row.file_path, pkg]);
    const occurrenceIndex = counters.get(groupKey) ?? 0;
    counters.set(groupKey, occurrenceIndex + 1);
    const fingerprint = fingerprintFinding({
      moduleId: row.module_id,
      ruleId: row.rule_id,
      file: row.file_path,
      package: pkg,
      occurrenceIndex,
    });
    const cvssRaw = row.cvss_score === null || row.cvss_score === undefined ? null : Number(row.cvss_score);
    // EPSS, KEV and reachability are not collected yet: computeSeverity lists them as unavailable signals.
    const { severity, basis } = computeSeverity({
      moduleId: row.module_id,
      scannerSeverity: row.severity,
      confidence: row.confidence,
      cvssScore: cvssRaw !== null && Number.isFinite(cvssRaw) ? cvssRaw : null,
      epss: null,
      kev: null,
      reachability: null,
    });
    const cwe = row.cwe ?? [];
    return {
      row,
      fingerprint,
      severity,
      basisJson: JSON.stringify(basis),
      standardsJson: JSON.stringify(standardsForCwe(cwe)),
      cweJson: JSON.stringify(cwe),
    };
  }

  private async upsertChunk(ctx: PromotionContext, items: PromotedItem[], detectedAt: Date, stats: PromotionStats): Promise<void> {
    if (items.length === 0) return;
    const { client, orgId, auditId, projectId } = ctx;

    // 1. Insert unknown fingerprints as open. DO NOTHING keeps this safe under concurrent finishes.
    const inserted = await client.query<{ fingerprint: string }>(
      `/* promo:insert */ INSERT INTO findings
         (org_id, project_id, fingerprint, module_id, rule_id, title, description, severity, severity_basis,
          confidence, status, first_seen_audit_id, last_seen_audit_id, first_detected_at, last_detected_at,
          standards, cwe, package_ecosystem, package_name, installed_version, fixed_version, file_path, line)
       SELECT $1::uuid, $2::uuid, t.fp, t.module_id, t.rule_id, t.title, t.description, t.severity,
              t.basis::jsonb, t.confidence, 'open', $3::uuid, $3::uuid, $4::timestamptz, $4::timestamptz,
              t.standards::jsonb, ARRAY(SELECT jsonb_array_elements_text(t.cwe::jsonb)),
              t.pkg_eco, t.pkg_name, t.inst_ver, t.fix_ver, t.file_path, t.line
         FROM unnest($5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[],
                     $12::text[], $13::text[], $14::text[], $15::text[], $16::text[], $17::text[], $18::text[],
                     $19::text[], $20::int[])
              AS t(fp, module_id, rule_id, title, description, severity, basis, confidence, standards, cwe,
                   pkg_eco, pkg_name, inst_ver, fix_ver, file_path, line)
       ON CONFLICT (project_id, fingerprint) DO NOTHING
       RETURNING fingerprint`,
      [
        orgId,
        projectId,
        auditId,
        detectedAt,
        items.map((i) => i.fingerprint),
        items.map((i) => i.row.module_id),
        items.map((i) => i.row.rule_id),
        items.map((i) => i.row.title),
        items.map((i) => i.row.description),
        items.map((i) => i.severity),
        items.map((i) => i.basisJson),
        items.map((i) => i.row.confidence),
        items.map((i) => i.standardsJson),
        items.map((i) => i.cweJson),
        items.map((i) => i.row.package_ecosystem),
        items.map((i) => i.row.package_name),
        items.map((i) => i.row.installed_version),
        items.map((i) => i.row.fixed_version),
        items.map((i) => i.row.file_path),
        items.map((i) => i.row.line),
      ],
    );
    const created = new Set(inserted.rows.map((r) => r.fingerprint));
    stats.created += created.size;

    // 2. Lock and read every finding of this chunk (new and old) to learn ids and statuses.
    const existing = await client.query<ExistingRow>(
      `/* promo:existing */ SELECT id, fingerprint, status FROM findings
        WHERE project_id = $1::uuid AND fingerprint = ANY($2::text[]) FOR UPDATE`,
      [projectId, items.map((i) => i.fingerprint)],
    );
    const byFp = new Map(existing.rows.map((r) => [r.fingerprint, r]));

    const newIds: string[] = [];
    const reopenIds: string[] = [];
    const refresh: PromotedItem[] = [];
    const refreshIds: string[] = [];
    for (const item of items) {
      const f = byFp.get(item.fingerprint);
      if (!f) continue; // not visible after insert: should not happen (same tenant); skip safely
      if (created.has(item.fingerprint)) {
        newIds.push(f.id);
        continue;
      }
      refresh.push(item);
      refreshIds.push(f.id);
      if (f.status === 'verified_resolved') reopenIds.push(f.id);
    }

    if (newIds.length > 0) {
      await client.query(
        `/* promo:event-detected */ INSERT INTO finding_events (org_id, finding_id, type, payload)
         SELECT $1::uuid, x, 'detected', jsonb_build_object('auditId', $3::text) FROM unnest($2::uuid[]) AS x`,
        [orgId, newIds, auditId],
      );
    }

    // 3. Seen again after being verified fixed: event first, then the status change (the guard trigger
    //    reads events of the same transaction).
    if (reopenIds.length > 0) {
      await client.query(
        `/* promo:event-reopened */ INSERT INTO finding_events (org_id, finding_id, type, payload)
         SELECT $1::uuid, x, 'reopened', jsonb_build_object('auditId', $3::text, 'reason', 'detected_again')
           FROM unnest($2::uuid[]) AS x`,
        [orgId, reopenIds, auditId],
      );
      await client.query(
        `/* promo:reopen */ UPDATE findings
            SET status = 'reopened', reopen_count = reopen_count + 1, accepted_until = NULL, updated_at = now()
          WHERE id = ANY($1::uuid[]) AND status = 'verified_resolved'`,
        [reopenIds],
      );
      stats.reopened += reopenIds.length;
    }

    // 4. Refresh descriptive columns of known findings. Never moves last_seen backwards, so replaying
    //    an older audit cannot overwrite newer data. Status is not touched here.
    if (refresh.length > 0) {
      await client.query(
        `/* promo:refresh */ UPDATE findings f
            SET title = t.title, description = t.description, severity = t.severity, severity_basis = t.basis::jsonb,
                confidence = t.confidence, standards = t.standards::jsonb,
                cwe = ARRAY(SELECT jsonb_array_elements_text(t.cwe::jsonb)),
                installed_version = t.inst_ver, fixed_version = t.fix_ver, file_path = t.file_path, line = t.line,
                last_seen_audit_id = $2::uuid, last_detected_at = $3::timestamptz, updated_at = now()
           FROM unnest($1::uuid[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[],
                       $10::text[], $11::text[], $12::text[], $13::text[], $14::int[])
                AS t(id, title, description, severity, basis, confidence, standards, cwe, inst_ver, fix_ver,
                     file_path, line)
          WHERE f.id = t.id AND f.last_detected_at <= $3::timestamptz`,
        [
          refreshIds,
          auditId,
          detectedAt,
          refresh.map((i) => i.row.title),
          refresh.map((i) => i.row.description),
          refresh.map((i) => i.severity),
          refresh.map((i) => i.basisJson),
          refresh.map((i) => i.row.confidence),
          refresh.map((i) => i.standardsJson),
          refresh.map((i) => i.cweJson),
          refresh.map((i) => i.row.installed_version),
          refresh.map((i) => i.row.fixed_version),
          refresh.map((i) => i.row.file_path),
          refresh.map((i) => i.row.line),
        ],
      );
      stats.updated += refresh.length;
    }

    // 5. One occurrence per (finding, audit); a retry hits the unique key and does nothing.
    const occ = items.filter((i) => byFp.has(i.fingerprint));
    const occurrences = await client.query(
      `/* promo:occurrences */ INSERT INTO finding_occurrences
         (org_id, finding_id, audit_id, audit_finding_id, file_path, line, detected_at)
       SELECT $1::uuid, t.finding_id, $2::uuid, t.audit_finding_id, t.file_path, t.line, $3::timestamptz
         FROM unnest($4::uuid[], $5::uuid[], $6::text[], $7::int[]) AS t(finding_id, audit_finding_id, file_path, line)
       ON CONFLICT (finding_id, audit_id) DO NOTHING`,
      [
        orgId,
        auditId,
        detectedAt,
        occ.map((i) => byFp.get(i.fingerprint)!.id),
        occ.map((i) => i.row.id),
        occ.map((i) => i.row.file_path),
        occ.map((i) => i.row.line),
      ],
    );
    stats.occurrences += occurrences.rowCount ?? 0;
  }

  /** accepted_risk past accepted_until goes back to reopened so somebody looks at it again. */
  private async expireAcceptedRisks(ctx: PromotionContext): Promise<number> {
    const { client, orgId, projectId } = ctx;
    const due = await client.query<{ id: string }>(
      `/* promo:expire-select */ SELECT id FROM findings
        WHERE project_id = $1::uuid AND status = 'accepted_risk'
          AND accepted_until IS NOT NULL AND accepted_until <= now()
        FOR UPDATE`,
      [projectId],
    );
    if (due.rows.length === 0) return 0;
    const ids = due.rows.map((r) => r.id);
    await client.query(
      `/* promo:expire-event */ INSERT INTO finding_events (org_id, finding_id, type, payload)
       SELECT $1::uuid, x, 'acceptance_expired', '{}'::jsonb FROM unnest($2::uuid[]) AS x`,
      [orgId, ids],
    );
    await client.query(
      `/* promo:expire-update */ UPDATE findings
          SET status = 'reopened', reopen_count = reopen_count + 1, accepted_until = NULL, updated_at = now()
        WHERE id = ANY($1::uuid[]) AND status = 'accepted_risk'`,
      [ids],
    );
    return ids.length;
  }

  /**
   * Findings of COMPLETED modules that this audit did not see become verified_resolved, with a
   * 'verified' event recording the evidence (audit id, scanner, scanner version).
   */
  private async resolveAbsent(ctx: PromotionContext): Promise<number> {
    const { client, orgId, auditId, projectId } = ctx;
    // Scanner identity comes from this audit's findings of the module. When the module had no findings
    // we fall back to result_summary->>'scanner' / 'scannerVersion'; whether workers write those keys
    // is NOT verified, so the value may be 'unknown' (the audit id is still recorded as evidence).
    const modules = await client.query<{ module_id: string; scanner: string | null; scanner_version: string | null }>(
      `/* promo:modules */ SELECT m.module_id,
              coalesce((SELECT min(f.scanner) FROM audit_findings f WHERE f.audit_id = m.audit_id AND f.module_id = m.module_id),
                       m.result_summary->>'scanner') AS scanner,
              coalesce((SELECT min(f.scanner_version) FROM audit_findings f WHERE f.audit_id = m.audit_id AND f.module_id = m.module_id),
                       m.result_summary->>'scannerVersion') AS scanner_version
         FROM audit_modules m
        WHERE m.audit_id = $1::uuid AND m.status = 'completed'`,
      [auditId],
    );
    if (modules.rows.length === 0) return 0;
    const scannerOf = new Map(modules.rows.map((m) => [m.module_id, m]));

    const candidates = await client.query<{ id: string; module_id: string; status: string }>(
      `/* promo:resolve-select */ SELECT f.id, f.module_id, f.status FROM findings f
        WHERE f.project_id = $1::uuid AND f.module_id = ANY($2::text[]) AND f.status = ANY($3::text[])
          AND NOT EXISTS (SELECT 1 FROM finding_occurrences o WHERE o.finding_id = f.id AND o.audit_id = $4::uuid)
        FOR UPDATE OF f`,
      [projectId, [...scannerOf.keys()], [...RESOLVABLE], auditId],
    );
    // Same transition table as the manual actions: verified_resolved only with evidence.
    const eligible = candidates.rows.filter((c) =>
      canTransitionFinding(c.status as FindingStatus, 'verified_resolved', { hasJustification: false, hasEvidence: true }),
    );
    for (let i = 0; i < eligible.length; i += RESOLVE_CHUNK) {
      const chunk = eligible.slice(i, i + RESOLVE_CHUNK);
      const ids = chunk.map((c) => c.id);
      await client.query(
        `/* promo:verified-event */ INSERT INTO finding_events (org_id, finding_id, type, payload)
         SELECT $1::uuid, t.id, 'verified',
                jsonb_build_object('auditId', $2::text, 'scanner', t.scanner, 'scannerVersion', t.scanner_version)
           FROM unnest($3::uuid[], $4::text[], $5::text[]) AS t(id, scanner, scanner_version)`,
        [
          orgId,
          auditId,
          ids,
          chunk.map((c) => scannerOf.get(c.module_id)?.scanner ?? 'unknown'),
          chunk.map((c) => scannerOf.get(c.module_id)?.scanner_version ?? 'unknown'),
        ],
      );
      await client.query(
        `/* promo:resolve-update */ UPDATE findings SET status = 'verified_resolved', accepted_until = NULL, updated_at = now()
          WHERE id = ANY($1::uuid[]) AND status = ANY($2::text[])`,
        [ids, [...RESOLVABLE]],
      );
    }
    return eligible.length;
  }
}
