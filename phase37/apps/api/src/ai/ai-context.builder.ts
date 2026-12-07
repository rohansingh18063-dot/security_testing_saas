import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { containsLikelySecret } from '@audit/shared';
import type { PoolClient } from 'pg';
import {
  AI_EXCLUDED_MODULES,
  CONTEXT_MAX_CHARS,
  CONTEXT_MAX_ITEMS_PER_FINDING,
  CONTEXT_MAX_LINES,
} from './ai.constants';
import type { AiContextBundle, AiContextItem, AiFindingFacts } from './ai.types';
import { detectInjection } from './prompt-safety';

/**
 * Optional source of real code lines around a finding (enclosing function etc.). The tree-sitter context builder of
 * workstream 3b is expected to implement it. Without it, the model sees finding metadata and the masked evidence
 * the scanner stored, and the prompts tell it to answer "needs_review" when that is not enough.
 * TODO(pin on first install): bind AI_SNIPPET_SOURCE to the 3b implementation once its name is known.
 */
export const AI_SNIPPET_SOURCE = Symbol('AI_SNIPPET_SOURCE');
export interface AiSnippetSource {
  /** Plain text of lines startLine..endLine (inclusive) of `file` in the audit's snapshot, or null if unavailable. */
  getSnippet(args: { orgId: string; auditId: string; file: string; startLine: number; endLine: number }): Promise<string | null>;
}

const OMITTED = '[line omitted: looks like a credential]';

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** Replaces any line that looks like a credential. Runs BEFORE the gateway's own redaction (defence in depth). */
export function screenLines(text: string): string {
  return text
    .split(/\r?\n/)
    .slice(0, CONTEXT_MAX_LINES)
    .map((l) => (containsLikelySecret(l) ? OMITTED : l.slice(0, 400)))
    .join('\n')
    .slice(0, CONTEXT_MAX_CHARS);
}

const screenOne = (s: string | null, max: number): string | null =>
  s === null ? null : containsLikelySecret(s) ? OMITTED : s.slice(0, max);

interface Row {
  id: string;
  module_id: string;
  rule_id: string;
  title: string;
  description: string | null;
  severity: AiFindingFacts['severity'];
  confidence: AiFindingFacts['confidence'];
  status: string;
  cwe: string[] | null;
  audit_finding_id: string | null;
  evidence_masked: string | null;
  file_path: string | null;
  line: number | null;
  end_line: number | null;
}

/**
 * Builds the bounded, screened context for model calls from stored data only. Read-only: every query is a SELECT
 * with bound parameters, and the caller's client is already tenant-scoped (DbService.withTenant).
 */
@Injectable()
export class AiContextBuilder {
  constructor(@Optional() @Inject(AI_SNIPPET_SOURCE) private readonly snippets?: AiSnippetSource) {}

  /**
   * @param findingIds subjects (order is kept). Findings of excluded modules (secrets) are dropped silently:
   *                   the caller counts them via the plan endpoint.
   */
  async build(client: PoolClient, args: { orgId: string; auditId: string; findingIds: string[] }): Promise<AiContextBundle> {
    const { rows } = await client.query<Row>(
      `SELECT f.id, f.module_id, f.rule_id, f.title, f.description, f.severity, f.confidence, f.status, f.cwe,
              af.id AS audit_finding_id, af.evidence_masked,
              o.file_path, o.line, af.end_line
         FROM findings f
         JOIN finding_occurrences o ON o.finding_id = f.id AND o.audit_id = $2 AND o.org_id = $3
         LEFT JOIN audit_findings af ON af.id = o.audit_finding_id
        WHERE f.id = ANY($1::uuid[]) AND f.org_id = $3
          AND NOT (f.module_id = ANY($4::text[]))`,
      [args.findingIds, args.auditId, args.orgId, [...AI_EXCLUDED_MODULES]],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const findings: AiFindingFacts[] = [];
    const items: AiContextItem[] = [];
    const flags = new Set<string>();
    let evidenceN = 0;

    for (const id of args.findingIds) {
      const r = byId.get(id);
      if (!r) continue;
      const alias = `F${findings.length + 1}`;
      const facts: AiFindingFacts = {
        alias,
        findingId: r.id,
        auditFindingId: r.audit_finding_id,
        moduleId: r.module_id,
        ruleId: r.rule_id,
        title: screenOne(r.title, 300) ?? '',
        description: screenOne(r.description, 1500),
        severity: r.severity,
        confidence: r.confidence,
        status: r.status,
        filePath: r.file_path,
        line: r.line,
        endLine: r.end_line,
        cwe: r.cwe ?? [],
      };
      findings.push(facts);

      // Item 1: the finding record itself (always present, so every annotation can be evidence-linked).
      const start = Math.max(1, r.line ?? 1);
      const end = Math.max(start, r.end_line ?? start);
      const file = r.file_path ?? `finding:${r.rule_id}`; // 'finding:' = no file location (the finding record)
      const meta = [
        `Rule: ${r.rule_id}`,
        `Title: ${facts.title}`,
        facts.description ? `Description: ${facts.description}` : null,
        r.evidence_masked ? `Scanner evidence (masked): ${screenLines(r.evidence_masked)}` : null,
      ]
        .filter((x): x is string => x !== null)
        .join('\n');
      const pushItem = (text: string, s: number, e: number): void => {
        evidenceN += 1;
        items.push({ alias: `E${evidenceN}`, findingId: r.id, file, startLine: s, endLine: e, text, snippetHash: sha256(text) });
      };
      pushItem(meta, start, end);

      // Item 2: real code, only when a snippet source is bound and the finding has a location.
      if (this.snippets && r.file_path && r.line && CONTEXT_MAX_ITEMS_PER_FINDING > 1) {
        const raw = await this.snippets
          .getSnippet({ orgId: args.orgId, auditId: args.auditId, file: r.file_path, startLine: Math.max(1, start - 10), endLine: end + 10 })
          .catch(() => null); // missing snippet degrades to metadata-only, never fails the audit
        if (raw) pushItem(screenLines(raw), Math.max(1, start - 10), end + 10);
      }
    }

    // Injection scan over everything the model will read as data.
    for (const text of [...items.map((i) => i.text), ...findings.map((f) => `${f.title}\n${f.description ?? ''}`)]) {
      for (const name of detectInjection(text)) flags.add(name);
    }
    return { findings, items, injectionFlags: [...flags].sort() };
  }
}

/** Stable hash of what a call will be about: makes retries idempotent and changed input a new annotation. */
export function inputHashFor(bundle: AiContextBundle, promptVersion: string, extra = ''): string {
  const h = createHash('sha256').update(promptVersion).update(`#${extra}`);
  for (const f of bundle.findings) h.update(`|${f.findingId}:${f.severity}:${f.confidence}`);
  for (const i of bundle.items) h.update(`|${i.snippetHash}`);
  return h.digest('hex');
}
