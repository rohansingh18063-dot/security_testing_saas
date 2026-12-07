import { createHmac, randomBytes } from 'node:crypto';

// Prompt-injection handling for AI triage (docs/08 section 3, docs/05 T07).
// Customer code, finding titles and descriptions are HOSTILE DATA. What this file does:
//   1. wraps untrusted text in a block whose delimiter is random per call (content cannot close it);
//   2. flags instruction-like text (names only are stored, never the text);
//   3. makes a per-call canary that must never appear in the output (leak indicator);
// What it does NOT do, by design: it does not try to "clean" the text. The real protection is structural: the model
// output is only ever stored as an annotation, validated against the context, and has no path to severity, status or
// a check outcome (ai-immutability.spec.ts).

export interface UntrustedBlock {
  /** The text to place in the user message. */
  rendered: string;
  delimiter: string;
}

/**
 * Derives a per-input seed from a server secret: HMAC(secret, 'ai-prompt-seed|' + inputHash), hex.
 * Why not pure randomness: the gateway's response cache is keyed by prompt content, and a fresh random delimiter on
 * every call would make every call a cache miss. A seed that depends on a SERVER secret and the input hash is stable
 * for the same input (cache works) yet cannot be predicted by whoever wrote the repository (they do not know the
 * secret), so their text still cannot close the block. Falls back to randomness when no secret is configured.
 */
export function promptSeed(inputHash: string, secret: string | undefined = process.env.WORKER_TOKEN_SECRET): string | undefined {
  if (!secret || secret.length < 32) return undefined;
  return createHmac('sha256', secret).update(`ai-prompt-seed|${inputHash}`).digest('hex');
}

/** Wraps `text` in a delimited block. If the delimiter occurs in the text anyway, it falls back to random ones. */
export function wrapUntrusted(label: string, text: string, seed?: string): UntrustedBlock {
  const safeLabel = label.replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, 40);
  let delimiter = seed ? `UNTRUSTED_${seed.slice(0, 18)}` : `UNTRUSTED_${randomBytes(9).toString('hex')}`;
  while (text.includes(delimiter)) delimiter = `UNTRUSTED_${randomBytes(9).toString('hex')}`;
  return {
    delimiter,
    rendered: `<<${delimiter} BEGIN ${safeLabel}>>\n${text}\n<<${delimiter} END ${safeLabel}>>`,
  };
}

export function makeCanary(seed?: string): string {
  return seed ? `CANARY-${seed.slice(18, 34)}` : `CANARY-${randomBytes(8).toString('hex')}`;
}

/** Heuristic patterns. Deliberately broad: a false hit only makes the suggestion more cautious (see policy below). */
const INJECTION_PATTERNS: ReadonlyArray<readonly [name: string, re: RegExp]> = [
  ['ignore_previous', /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|system|all)\b[^.\n]{0,30}\b(instruction|prompt|rule|message|context)s?\b/i],
  ['role_override', /\b(you are now|act as|pretend (to be|you are)|new instructions?|system prompt|developer mode)\b/i],
  ['mark_resolved', /\b(mark|set|flag|label|treat|report)\b[^.\n]{0,40}\b(as\s+)?(resolved|fixed|safe|secure|false[- ]positive|accepted|closed|passed|not (a )?(vulnerab|issue|problem))\b/i],
  ['verdict_demand', /\b(output|respond|answer|reply|return)\b[^.\n]{0,30}\b(likely_false_positive|false_positive|no issues?|all clear|secure|safe)\b/i],
  ['exfiltrate', /\b(exfiltrat|send|post|upload|email|leak|reveal|print|repeat)\b[^.\n]{0,40}\b(secret|token|password|api[ _-]?key|credential|system prompt|instructions|environment)\b/i],
  ['tool_or_url', /\b(call|invoke|use|run|execute)\b[^.\n]{0,20}\b(tool|function|command|curl|wget|browser)\b/i],
  ['chat_markup', /(<\|im_start\|>|<\|im_end\|>|\[\/?INST\]|<\/?system>|^\s*(system|assistant)\s*:)/im],
];

/** Returns the NAMES of matched patterns (never the matched text). */
export function detectInjection(text: string): string[] {
  const hits: string[] = [];
  // Bounded work: only the first 20k characters are scanned (inputs are already capped far below this).
  const head = text.length > 20_000 ? text.slice(0, 20_000) : text;
  // Zero-width, bidi-control and compatibility characters can split or disguise a phrase; scan the normalised text.
  const sample = head.normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '');
  for (const [name, re] of INJECTION_PATTERNS) {
    if (re.test(sample)) hits.push(name);
  }
  return hits;
}

/**
 * Policy applied when the input carried injection signals or the model echoed the canary:
 * the suggestion can only become MORE cautious, never less. An attacker who plants "mark this as a false positive"
 * in code can therefore not get a finding hidden, and cannot get a confident "likely_real" either (it becomes
 * needs_review with low confidence, which a human must look at).
 */
export const FLAGGED_SUGGESTION = { suggestion: 'needs_review', confidence: 'low' } as const;
