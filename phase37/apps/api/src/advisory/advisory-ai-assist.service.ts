import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AdvisorySignal } from '@audit/shared';
import { DbService } from '../db/db.service';
import { SYSTEM_USER_ID } from '../ingest/ingest.service';
import { aiAssistEnabled } from './advisory-flags';
import { hypothesisDedupeKey } from './hypothesis-key';
import { AI_SYSTEM_PROMPT, parseAiHypotheses } from './hypothesis-ai';

/**
 * Narrow port to the LLM gateway (builder 3a's LlmGatewayService.complete). The integrator provides an adapter that
 * maps this to LlmRequest { purpose: 'module_assist', ... } and back. Keeping a port here means this module never
 * imports gateway internals and never builds a provider call itself: tier gate, redaction and budgets all stay in
 * the gateway. Returns null when the gateway blocks or refuses (policy tier, budget, redaction blocked).
 */
export interface AdvisoryLlmPort {
  complete(input: { orgId: string; auditId: string; system: string; user: string; maxOutputTokens: number }): Promise<{ text: string; model: string } | null>;
}
export const ADVISORY_LLM_PORT = Symbol('ADVISORY_LLM_PORT');

/**
 * Optional AI assist for module 14. OFF unless FEATURE_AI_ENABLED === 'true' AND a port is wired. The model sees:
 * the org's business-rules text (a person wrote it; the gateway redacts again) and the scanner's signal LIST
 * (category, kind, file path, line numbers, snippet hash). It never sees code. Output is validated by
 * parseAiHypotheses and stored as 'ai_generated' hypotheses that need human review; it cannot touch a finding,
 * a severity, a status or a check outcome (no such code path exists in this file).
 */
@Injectable()
export class AdvisoryAiAssistService {
  private readonly logger = new Logger(AdvisoryAiAssistService.name);

  constructor(
    private readonly db: DbService,
    @Optional() @Inject(ADVISORY_LLM_PORT) private readonly llm?: AdvisoryLlmPort,
  ) {}

  /** Never throws: AI is an optional extra and must not fail the module. Returns how many hypotheses were stored. */
  async assist(orgId: string, auditId: string, projectId: string, signals: readonly AdvisorySignal[]): Promise<number> {
    if (!aiAssistEnabled() || !this.llm || signals.length === 0) return 0;
    try {
      const rules = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, (client) =>
        client.query<{ rules_text: string }>(
          'SELECT rules_text FROM advisory_business_rules WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 1',
          [projectId],
        ),
      );
      const evidence = signals.map((s) => s.evidence);
      const user = [
        '<business_rules>',
        rules.rows[0]?.rules_text ?? '(none provided)',
        '</business_rules>',
        '<signals>',
        JSON.stringify(signals.slice(0, 300).map((s) => ({ category: s.category, kind: s.kind, evidence: s.evidence }))),
        '</signals>',
      ].join('\n');
      const res = await this.llm.complete({ orgId, auditId, system: AI_SYSTEM_PROMPT, user, maxOutputTokens: 2000 });
      if (!res) return 0;
      const parsed = parseAiHypotheses(res.text, evidence, res.model);
      if (parsed.accepted.length === 0) return 0;
      const stored = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
        let n = 0;
        for (const h of parsed.accepted) {
          const r = await client.query(
            `INSERT INTO advisory_hypotheses
               (org_id, audit_id, project_id, dedupe_key, title, description, category, evidence, confidence, origin, model, prompt_version)
             VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::jsonb, $9, 'ai_generated', $10, $11)
             ON CONFLICT (audit_id, dedupe_key) DO NOTHING`,
            [orgId, auditId, projectId, hypothesisDedupeKey(h), h.title, h.description, h.category, JSON.stringify(h.evidence), h.confidence, h.model ?? null, h.promptVersion ?? null],
          );
          n += r.rowCount ?? 0;
        }
        return n;
      });
      this.logger.log(`ai hypotheses audit=${auditId} stored=${stored} discarded=${JSON.stringify(parsed.discarded)}`);
      return stored;
    } catch (e) {
      // Name only: never the model text, the rules or a path.
      this.logger.warn(`ai assist skipped audit=${auditId} reason=${e instanceof Error ? e.name : 'unknown'}`);
      return 0;
    }
  }
}
