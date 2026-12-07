import type { AdvisoryEvidenceRef, AdvisorySignal } from '@audit/shared';
import { evidenceForLine, signal, type DeterministicHypothesis, type FileView } from './signal-types.js';

/**
 * Module 14: deterministic business-logic HYPOTHESES from simple file-level patterns (Doc 03).
 * Every result is a hypothesis with a cited location, confidence 'low' or 'medium', and no severity: it can never be
 * a failed check and never touches a finding. Text is a fixed template per category (no code is copied in), so
 * prompt-injection text inside customer code has no way to reach any output or any LLM from this file.
 *
 * Limits (shown to the user): pattern checks cannot know the intended business rules and have false positives.
 * A file-level "absence" test (no signature check anywhere in the file) can miss verification done in a shared
 * middleware, which is exactly why these are hypotheses.
 */

const CODE_PATH_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|rb|go|java|kt|php|cs)$/i;
const TEST_PATH_RE = /(^|\/)(?:tests?|__tests__|spec|e2e)\/|\.(?:test|spec)\.[a-z]+$/i;

const WEBHOOK_ROUTE_RE =
  /(?:\b(?:app|router|server|api)\.(?:post|all|use)\s*\(\s*['"`][^'"`]*webhook|@(?:Post|RequestMapping|PostMapping)\s*\(\s*['"`][^'"`]*webhook|\bdef\s+\w*webhook\w*\s*\(|\bfunc\s+\w*[Ww]ebhook\w*\s*\()/i;
const SIGNATURE_RE = /(constructEvent|verify_?signature|verifySignature|hmac|timingSafeEqual|compare_digest|stripe-signature|x-hub-signature|svix|Webhook\.verify|signing[_-]?secret)/i;
const IDEMPOTENCY_RE = /(idempot|event\.id|eventId|event_id|processed_?events|already[_ ]processed|dedup)/i;

const CLIENT_PRICE_RE = /\b(?:req|request|ctx|c)\.(?:body|query|params|json)\??\.(?:price|amount|total|unit_?amount|discount|cost|fee)\b/;
const PAYMENT_CONTEXT_RE = /(stripe|paypal|braintree|adyen|checkout|paymentIntent|payment_intent|charge|invoice|order)/i;

const BY_ID_LOOKUP_RE = /(?:findById|findByPk|find_by_id|findUnique|findOne|get_object_or_404|Model\.find)\b.*\b(?:req|request|ctx)\.params\.\w*id\b/i;
const OWNERSHIP_RE = /(userId|user_id|orgId|org_id|ownerId|owner_id|tenantId|tenant_id|req\.user|request\.user|currentUser|ctx\.user|session\.user)/;

const REFUND_RE = /\b(?:refund|issue_?credit|apply_?credit|creditAccount)\w*\s*\(/i;
const MONEY_SAFETY_RE = /(transaction|BEGIN|idempot|for update|forUpdate|lock|max_?refund|limit|already[_ ]refunded)/i;

const DISCOUNT_RE = /\b(?:apply|redeem|validate)_?(?:coupon|promo|discount)\w*\s*\(|\b(?:coupon|promo)(?:Code)?\s*=/i;
const DISCOUNT_SAFETY_RE = /(max_?uses|usage_?(?:count|limit)|used_?at|expires|redeemed|only[_ ]once|per[_ ]user)/i;

interface Rule {
  category: DeterministicHypothesis['category'];
  title: string;
  description: string;
  confidence: 'low' | 'medium';
  /** Returns the 1-based line of the trigger when the file matches, else null. */
  match: (f: FileView) => number | null;
}

function firstLine(f: FileView, re: RegExp): number | null {
  const i = f.lines.findIndex((l) => l.length <= 2000 && re.test(l));
  return i < 0 ? null : i + 1;
}

const RULES: readonly Rule[] = [
  {
    category: 'webhook_signature',
    title: 'A webhook handler may accept events without checking the sender',
    description:
      'This file defines a webhook route but no signature or HMAC check was found in the same file. If the check lives elsewhere (for example a shared middleware) this is a false alarm. A person should confirm that only genuine events from the provider are accepted.',
    confidence: 'medium',
    match: (f) => (WEBHOOK_ROUTE_RE.test(f.text) && !SIGNATURE_RE.test(f.text) ? firstLine(f, WEBHOOK_ROUTE_RE) : null),
  },
  {
    category: 'webhook_idempotency',
    title: 'A webhook handler may process the same event twice',
    description:
      'This file defines a webhook route but no sign of duplicate-event protection (such as storing processed event ids) was found in the same file. Providers resend events, so a person should check what happens on a repeat delivery.',
    confidence: 'low',
    match: (f) => (WEBHOOK_ROUTE_RE.test(f.text) && !IDEMPOTENCY_RE.test(f.text) ? firstLine(f, WEBHOOK_ROUTE_RE) : null),
  },
  {
    category: 'client_side_price',
    title: 'A price or amount may be taken from the request instead of the server',
    description:
      'A request value named like a price, amount or discount is read in a file that deals with payments. If the server uses it directly, a customer could change what they pay. A person should confirm the amount is looked up or recomputed on the server.',
    confidence: 'medium',
    match: (f) => (PAYMENT_CONTEXT_RE.test(f.text) ? firstLine(f, CLIENT_PRICE_RE) : null),
  },
  {
    category: 'missing_ownership_check',
    title: 'A record may be fetched by id without checking who owns it',
    description:
      'A record is looked up using an id from the request, and this file shows no user, organisation or owner condition. If nothing else restricts access, one customer might read or change another customer\'s data. A person should confirm the ownership check.',
    confidence: 'low',
    match: (f) => (!OWNERSHIP_RE.test(f.text) ? firstLine(f, BY_ID_LOOKUP_RE) : null),
  },
  {
    category: 'refund_or_credit_flow',
    title: 'A refund or credit may be applied without guards against repeats',
    description:
      'A refund or credit function is called in a file that shows no transaction, lock, idempotency key or limit. A person should check whether the same refund could be issued twice or exceed the original payment.',
    confidence: 'low',
    match: (f) => (!MONEY_SAFETY_RE.test(f.text) ? firstLine(f, REFUND_RE) : null),
  },
  {
    category: 'discount_or_coupon_flow',
    title: 'A coupon or discount may be reusable beyond its intended limits',
    description:
      'Coupon or discount handling appears in a file with no sign of a usage limit, expiry or per-user rule. A person should check how many times and by whom a code can be redeemed.',
    confidence: 'low',
    match: (f) => (!DISCOUNT_SAFETY_RE.test(f.text) ? firstLine(f, DISCOUNT_RE) : null),
  },
];

export interface LogicResult {
  hypotheses: DeterministicHypothesis[];
  /** One 'logic_candidate' signal per hypothesis location: this is the (code-free) list an optional AI step may cite. */
  signals: AdvisorySignal[];
}

export function logicHypotheses(files: readonly FileView[]): LogicResult {
  const hypotheses: DeterministicHypothesis[] = [];
  const signals: AdvisorySignal[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    if (!CODE_PATH_RE.test(f.path) || TEST_PATH_RE.test(f.path)) continue;
    for (const r of RULES) {
      const line = r.match(f);
      if (line === null) continue;
      const key = `${r.category}\u0000${f.path}`;
      if (seen.has(key)) continue; // one hypothesis per category per file
      seen.add(key);
      const ev: AdvisoryEvidenceRef = evidenceForLine(f.path, line, f.lines[line - 1] ?? '');
      hypotheses.push({
        title: r.title,
        description: r.description,
        category: r.category,
        evidence: [ev],
        confidence: r.confidence,
        origin: 'deterministic',
      });
      signals.push(signal(r.category, 'logic_candidate', ev));
    }
  }
  return { hypotheses, signals };
}
