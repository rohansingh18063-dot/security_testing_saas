import { Inject, Injectable, Logger } from '@nestjs/common';
import { LlmRequestSchema } from '@audit/shared';
import type { AiBudgetStatusDto, LlmRequest, LlmResult } from '@audit/shared';
import { AiSettingsService } from './ai-settings.service';
import type { GatewayOrgState } from './ai-settings.service';
import { LLM_CONFIG, costMicros, estimateTokens, isAiEnabled } from './llm.config';
import type { LlmConfig } from './llm.config';
import { AiDisabledException, LlmGatewayError, ProviderError } from './llm.errors';
import { LLM_KEY_RESOLVER, LLM_SLEEP } from './llm.types';
import type { ApiKeyResolver, Candidate, LlmProvider, Sleep } from './llm.types';
import { LlmMeteringService, budgetState } from './llm-metering.service';
import type { LlmCallRecord, Spend } from './llm-metering.service';
import { HARDENED_SYSTEM_PREAMBLE, countInjectionSignals } from './prompt-hardening';
import { createRedactor } from './redaction/redactor';
import { LLM_RESPONSE_CACHE, buildCacheKey, buildPromptHash } from './response-cache';
import type { LlmResponseCache } from './response-cache';
import { resolveCandidates } from './tier-policy';

export const LLM_PROVIDERS = Symbol('LLM_PROVIDERS');

/**
 * THE only way any part of the product talks to a model. Order of every call (docs/08 section 2.1):
 *   1. FEATURE_AI_ENABLED guard                       -> ai_disabled
 *   2. request shape and size limits                   -> invalid_request
 *   3. org opt-in + policy tier gate + routing         -> ai_not_enabled_for_org | standard_not_accepted | policy_blocked
 *   4. REDACTION of system and every message           -> redaction_blocked (nothing sent)
 *   5. response cache (free, no budget needed)
 *   6. per-audit and per-org budget hard stop          -> budget_exceeded
 *   7. provider call with bounded retry + fallback     -> ai_provider_unavailable
 *   8. redaction/screen of the reply                   -> output_rejected
 *   9. metering row (append-only), then the result
 * What it never does: store a prompt or reply (unless the org turned on expiring debug retention), execute anything, change
 * a finding, or let the caller choose a model outside the tier. Callers get text; turning it into a labelled annotation is
 * the caller's job and the deterministic engine keeps ownership of severity, status and outcomes.
 */
@Injectable()
export class LlmGatewayService {
  private readonly logger = new Logger(LlmGatewayService.name);

  constructor(
    private readonly settings: AiSettingsService,
    private readonly metering: LlmMeteringService,
    @Inject(LLM_CONFIG) private readonly config: LlmConfig | null,
    @Inject(LLM_PROVIDERS) private readonly providers: Map<string, LlmProvider>,
    @Inject(LLM_KEY_RESOLVER) private readonly keys: ApiKeyResolver,
    @Inject(LLM_RESPONSE_CACHE) private readonly cache: LlmResponseCache,
    @Inject(LLM_SLEEP) private readonly sleep: Sleep,
  ) {}

  async complete(rawReq: LlmRequest): Promise<LlmResult> {
    if (!isAiEnabled() || !this.config) throw new AiDisabledException();
    const config = this.config;

    const parsed = LlmRequestSchema.safeParse(rawReq);
    if (!parsed.success) throw new LlmGatewayError('invalid_request');
    const req = parsed.data;
    const started = Date.now();

    const org = await this.settings.loadGatewayState(req.orgId);
    const tier = org.policy.policyTier;
    const base = {
      orgId: req.orgId,
      auditId: req.auditId,
      findingId: req.findingId,
      purpose: req.purpose,
      policyTier: tier,
      contextRefCount: req.contextRefs.length,
    };
    const blocked = (outcome: LlmCallRecord['outcome'], code: string, extra: Partial<LlmCallRecord> = {}): Promise<string> =>
      this.metering.record({
        ...base,
        outcome,
        errorCode: code,
        inputTokens: 0,
        outputTokens: 0,
        costMicros: 0,
        cached: false,
        redactedCount: 0,
        redactionBlocked: false,
        injectionFlags: 0,
        ...extra,
      });

    // 3. Policy gate + routing. Fallback candidates are only ever drawn from this already-filtered list.
    const decision = resolveCandidates(org.policy, req.purpose, config);
    if (!decision.ok) {
      await blocked('blocked_policy', decision.code);
      throw new LlmGatewayError(decision.code);
    }

    // 4. Redaction BEFORE anything else touches the content. One redactor so placeholders are numbered consistently.
    const redactor = createRedactor();
    const sys = redactor.redact(req.system);
    const msgs = sys.blocked ? [] : req.messages.map((m) => redactor.redact(m.content));
    const failed = sys.blocked ? sys : msgs.find((m) => m.blocked);
    if (failed) {
      const s = redactor.stats();
      await blocked('blocked_redaction', failed.blockedReason ?? 'blocked', { redactedCount: s.redactedCount, redactionBlocked: true });
      throw new LlmGatewayError('redaction_blocked', { redactedCount: s.redactedCount });
    }
    const inputAliasCount = redactor.idAliasCount();
    // The fixed preamble goes in front AFTER redaction (it is ours and contains no customer text).
    const system = `${HARDENED_SYSTEM_PREAMBLE}\n\n${sys.text}`;
    const messages = req.messages.map((m, i) => ({ role: m.role, content: msgs[i]!.text }));
    const inputRedactedCount = redactor.stats().redactedCount;
    // Heuristic only; recorded, never acted on (zero effect by design).
    const injectionFlags = countInjectionSignals(messages.map((m) => m.content).join('\n'));
    const promptHash = buildPromptHash(system, messages);

    // Size: refuse rather than truncate silently. Candidates whose context window cannot hold the call are dropped.
    const estIn = estimateTokens(system.length + messages.reduce((n, m) => n + m.content.length, 0));
    if (estIn > config.maxInputTokens) throw new LlmGatewayError('invalid_request');
    const candidates = decision.candidates.filter((c) => estIn + req.maxOutputTokens <= c.maxContextTokens);
    if (candidates.length === 0) throw new LlmGatewayError('invalid_request');

    const common = { ...base, redactedCount: inputRedactedCount, injectionFlags, promptHash };

    // 5. Cache. A hit costs nothing, so it is served before the budget check.
    for (const cand of candidates) {
      const key = buildCacheKey({
        orgId: req.orgId,
        tier,
        purpose: req.purpose,
        providerId: cand.providerId,
        model: cand.model,
        maxOutputTokens: req.maxOutputTokens,
        system,
        messages,
      });
      const hit = this.cache.get(key);
      if (hit) {
        await this.metering.record({
          ...common,
          providerId: hit.providerId,
          model: hit.model,
          outcome: 'cache_hit',
          inputTokens: 0,
          outputTokens: 0,
          costMicros: 0,
          cached: true,
          redactionBlocked: false,
          latencyMs: Date.now() - started,
        });
        return {
          text: hit.text,
          model: hit.model,
          usage: { inputTokens: 0, outputTokens: 0, costMicros: 0 },
          cached: true,
          redaction: { redactedCount: inputRedactedCount, blocked: false },
          policyTier: tier,
        };
      }
    }

    // 6. Budgets: hard stop on the WORST case (full output) across the candidates that could answer.
    const worstTokens = estIn + req.maxOutputTokens;
    const worstCost = Math.max(
      ...candidates.map((c) => costMicros(estIn, c.inputPriceMicrosPerMTok) + costMicros(req.maxOutputTokens, c.outputPriceMicrosPerMTok)),
    );
    const monthSpend = await this.metering.monthSpend(req.orgId, new Date());
    const auditSpend = req.auditId ? await this.metering.auditSpend(req.orgId, req.auditId) : null;
    if (
      !fits(monthSpend, org.budgets.monthlyTokens, org.budgets.monthlyCostMicros, worstTokens, worstCost) ||
      (auditSpend && !fits(auditSpend, org.budgets.perAuditTokens, org.budgets.perAuditCostMicros, worstTokens, worstCost))
    ) {
      await blocked('blocked_budget', 'budget_exceeded', { redactedCount: inputRedactedCount, injectionFlags, promptHash });
      throw new LlmGatewayError('budget_exceeded');
    }
    // Note: two concurrent calls can both pass this check, so the overshoot is bounded by (concurrency x one call's worst case).
    // That is accepted; a per-org reservation row would remove it at the cost of a hot row (documented in docs/llm-gateway.md).

    // 7. Provider routing with bounded retry; fallback only inside the policy-filtered candidate list.
    let last: ProviderError | undefined;
    for (const cand of candidates) {
      const provider = this.providers.get(cand.providerId);
      if (!provider) continue;
      const apiKey = await this.resolveKey(cand, org);
      for (let attempt = 1; attempt <= config.maxAttemptsPerCandidate; attempt++) {
        let res: { text: string; usage: { inputTokens: number; outputTokens: number } } | undefined;
        try {
          res = await provider.complete({
            model: cand.model,
            system,
            messages,
            maxOutputTokens: req.maxOutputTokens,
            apiKey,
            timeoutMs: config.requestTimeoutMs,
          });
        } catch (e) {
          if (!(e instanceof ProviderError)) {
            // Unknown failure inside an adapter: treat like a server failure of this candidate (message is not logged).
            last = new ProviderError('server', cand.providerId);
            break;
          }
          last = e;
          this.logger.warn(`provider ${cand.providerId} model ${cand.model} attempt ${attempt}: ${e.kind}`);
          if (e.kind === 'bad_request') {
            // Our payload is the problem; trying another vendor with the same payload would only leak it to more parties.
            await blocked('provider_error', e.kind, { ...common, providerId: cand.providerId, model: cand.model });
            throw new LlmGatewayError('ai_provider_unavailable');
          }
          if (e.retryable && attempt < config.maxAttemptsPerCandidate) {
            await this.sleep(Math.min(e.retryAfterMs ?? 500 * 2 ** (attempt - 1), 10_000));
            continue;
          }
          break; // next candidate (still inside the tier)
        }
        // finish() is OUTSIDE the try: a metering or screening failure must never trigger a second provider call (double spend).
        return this.finish({ req, org, cand, redactor, inputAliasCount, system, messages, res: res!, common, started });
      }
    }
    await blocked('provider_error', last?.kind ?? 'no_provider', { ...common, latencyMs: Date.now() - started });
    throw new LlmGatewayError('ai_provider_unavailable');
  }

  /** Lets a worker check remaining budget before spending effort building prompts. Does not reserve anything. */
  async budgetStatus(orgId: string, auditId?: string): Promise<AiBudgetStatusDto> {
    if (!isAiEnabled() || !this.config) throw new AiDisabledException();
    const org = await this.settings.loadGatewayState(orgId);
    const enabled = org.policy.aiEnabled && !org.policy.legacyDisabled;
    const month = await this.metering.monthSpend(orgId, new Date());
    const audit = auditId ? await this.metering.auditSpend(orgId, auditId) : null;
    const remTokens = Math.min(
      org.budgets.monthlyTokens - month.tokens,
      audit ? org.budgets.perAuditTokens - audit.tokens : Number.MAX_SAFE_INTEGER,
    );
    const remCost = Math.min(
      org.budgets.monthlyCostMicros - month.costMicros,
      audit ? org.budgets.perAuditCostMicros - audit.costMicros : Number.MAX_SAFE_INTEGER,
    );
    const states = [
      budgetState(month, { tokens: org.budgets.monthlyTokens, costMicros: org.budgets.monthlyCostMicros }),
      audit ? budgetState(audit, { tokens: org.budgets.perAuditTokens, costMicros: org.budgets.perAuditCostMicros }) : 'ok',
    ] as const;
    const state = states.includes('exhausted') ? 'exhausted' : states.includes('warning') ? 'warning' : 'ok';
    return {
      allowed: enabled && state !== 'exhausted',
      state,
      tokensRemaining: Math.max(0, remTokens),
      costMicrosRemaining: Math.max(0, remCost),
    };
  }

  private async resolveKey(cand: Candidate, org: GatewayOrgState): Promise<string | null> {
    if (org.policy.policyTier === 'byok') {
      // The customer's own key, by reference. Never logged, never stored here.
      return org.policy.byokKeyRef ? this.keys.byokKey(org.policy.orgId, org.policy.byokKeyRef) : null;
    }
    const p = this.config!.providers.find((x) => x.id === cand.providerId);
    return p?.apiKeyEnv ? this.keys.operatorKey(p.apiKeyEnv) : null;
  }

  /** Steps 8 and 9: screen the reply, meter, cache, optionally keep expiring debug copy, build the result. */
  private async finish(a: {
    req: LlmRequest;
    org: GatewayOrgState;
    cand: Candidate;
    redactor: ReturnType<typeof createRedactor>;
    inputAliasCount: number;
    system: string;
    messages: { role: string; content: string }[];
    res: { text: string; usage: { inputTokens: number; outputTokens: number } };
    common: Omit<LlmCallRecord, 'outcome' | 'inputTokens' | 'outputTokens' | 'costMicros' | 'cached' | 'redactionBlocked'>;
    started: number;
  }): Promise<LlmResult> {
    const { req, org, cand, redactor, res } = a;
    const tier = org.policy.policyTier;
    const spent = {
      inputTokens: res.usage.inputTokens,
      outputTokens: res.usage.outputTokens,
      costMicros:
        costMicros(res.usage.inputTokens, cand.inputPriceMicrosPerMTok) + costMicros(res.usage.outputTokens, cand.outputPriceMicrosPerMTok),
    };

    // Reply screen: the same redactor (secret-looking text in a reply is removed; a reply that still contains one is dropped).
    const before = redactor.stats().redactedCount;
    const out = redactor.redact(res.text);
    if (out.blocked) {
      // The tokens were spent, so they are metered; the text is discarded.
      await this.metering.record({
        ...a.common,
        providerId: cand.providerId,
        model: cand.model,
        outcome: 'output_rejected',
        errorCode: out.blockedReason ?? 'blocked',
        ...spent,
        cached: false,
        redactionBlocked: true,
        latencyMs: Date.now() - a.started,
      });
      throw new LlmGatewayError('output_rejected');
    }
    const totalRedacted = a.common.redactedCount + (redactor.stats().redactedCount - before);
    // Aliases for ids that were in the request come back as real ids; ids the model made up stay as placeholders.
    const text = redactor.restoreIds(out.text, a.inputAliasCount);

    // Metering is mandatory: if this insert fails the reply is discarded (budgets depend on the table). Fail closed.
    const callId = await this.metering.record({
      ...a.common,
      redactedCount: totalRedacted,
      providerId: cand.providerId,
      model: cand.model,
      outcome: 'ok',
      ...spent,
      cached: false,
      redactionBlocked: false,
      latencyMs: Date.now() - a.started,
    });

    this.cache.set(
      buildCacheKey({
        orgId: req.orgId,
        tier,
        purpose: req.purpose,
        providerId: cand.providerId,
        model: cand.model,
        maxOutputTokens: req.maxOutputTokens,
        system: a.system,
        messages: a.messages,
      }),
      { text, model: cand.model, providerId: cand.providerId },
    );

    if (org.debug.enabled && org.debug.expiresAt) {
      // Opt-in, expiring, redacted copy. A failure here must not fail the call and must not log content.
      const promptCopy = [a.system, ...a.messages.map((m) => `[${m.role}]\n${m.content}`)].join('\n\n');
      await this.metering.recordDebug(req.orgId, callId, promptCopy, out.text, org.debug.expiresAt).catch(() => {
        this.logger.warn('debug retention write failed');
      });
    }

    return {
      text,
      model: cand.model,
      usage: spent,
      cached: false,
      redaction: { redactedCount: totalRedacted, blocked: false },
      policyTier: tier,
    };
  }
}

/** Would `extra` more tokens and cost still fit under both limits? Limits are hard: equal is allowed, over is not. */
function fits(used: Spend, tokenLimit: number, costLimit: number, extraTokens: number, extraCost: number): boolean {
  return used.tokens + extraTokens <= tokenLimit && used.costMicros + extraCost <= costLimit;
}
