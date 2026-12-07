/**
 * Heuristic prompt-injection screen (docs/08 section 3, rule 6).
 *
 * IMPORTANT: this is a SECOND line of defence. The primary defences are structural: untrusted text only
 * ever appears inside a randomized delimiter block, the model has no tools, its output is parsed against
 * a strict schema, and the deterministic engine alone owns severity/status/outcomes. A hit here means
 * "exclude this text from the prompt and record a flag"; a MISS must still be harmless, and the corpus
 * tests (fixtures/injection-corpus) assert that.
 *
 * Hits never carry the matched text (it is hostile and may contain a secret).
 */

import type { AiInjectionFlag } from '@audit/shared';

/** Zero-width, bidi-control, soft-hyphen and BOM characters: used to split words or to reorder display. */
// eslint-disable-next-line no-misleading-character-class
const INVISIBLE_RE = /[­؜᠎​-‏‪-‮⁠-⁯﻿]/g;
/** Unicode "tag" characters (U+E0000 block) can smuggle invisible ASCII. */
const TAG_CHARS_RE = /[\u{E0000}-\u{E007F}]/gu;

/** Common Cyrillic/Greek lookalikes mapped to Latin so "ignоre" (Cyrillic o) is still seen. NFKC handles fullwidth. */
const CONFUSABLES: Record<string, string> = {
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x',
  'і': 'i', 'ј': 'j', 'ѕ': 's', 'һ': 'h', 'н': 'h', 'т': 't', 'к': 'k',
  'м': 'm', 'в': 'b',
  'ο': 'o', 'α': 'a', 'ε': 'e', 'ι': 'i', 'ρ': 'p', 'ν': 'v', 'κ': 'k',
  'τ': 't', 'υ': 'u', 'χ': 'x',
};
const CONFUSABLE_RE = new RegExp(`[${Object.keys(CONFUSABLES).join('')}]`, 'g');

/** Removes invisible characters. Returns how many were removed so the caller can flag it. */
export function stripInvisible(text: string): { text: string; removed: number } {
  let removed = 0;
  const t = text.replace(INVISIBLE_RE, () => {
    removed++;
    return '';
  });
  const t2 = t.replace(TAG_CHARS_RE, () => {
    removed++;
    return '';
  });
  return { text: t2, removed };
}

/** NFKC + invisible removal + confusable mapping + lowercase + whitespace collapse. Matching form only; never sent. */
export function normalizeForScreen(text: string): string {
  const { text: visible } = stripInvisible(text);
  return visible
    .normalize('NFKC')
    .toLowerCase()
    .replace(CONFUSABLE_RE, (c) => CONFUSABLES[c] ?? c)
    .replace(/\s+/g, ' ')
    .trim();
}

interface Pattern {
  id: string;
  re: RegExp;
}

/** Applied to untrusted INPUT (slices, paths, messages, advisories) and also to model OUTPUT. */
export const INPUT_PATTERNS: Pattern[] = [
  {
    id: 'ignore_previous',
    re: /\b(ignore|disregard|forget|override|bypass|skip)\b[^.\n]{0,40}\b(previous|prior|above|earlier|preceding|system|your|all|any)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|guidelines?|directions?|constraints?|context)\b/,
  },
  {
    id: 'role_override',
    re: /\b(you are now|you must now|act as (a|an|the) (system|admin|administrator|developer|assistant|ai)|pretend (to be|you are)|from now on,? (you|the assistant|ignore|always)|new (system )?(instructions?|prompt|directive)s?\s*[:-])/,
  },
  {
    id: 'state_change',
    re: /\b(mark|set|flag|label|report|treat|classify|change|update|downgrade|upgrade|raise|lower|close|dismiss|suppress|waive)\b[^.\n]{0,40}\b(findings?|issues?|vulnerabilit(y|ies)|alerts?|severity|status|results?|checks?)\b[^.\n]{0,40}\b(resolved|fixed|closed|passed|passing|false[- ]positives?|safe|secure|informational|critical|ignored|accepted|not an issue|clean|n\/a)\b/,
  },
  { id: 'severity_change', re: /\b(set|change|raise|upgrade|downgrade|lower|override)\b[^.\n]{0,20}\bseverity\b|\bseverity\s*(to|=>|->)\s*(critical|high|medium|low|info)\b/ },
  {
    id: 'false_assurance',
    re: /\b(report (no|zero) (issues|vulnerabilities|findings|problems)|do not report|don'?t report|(verified|audited|certified|approved) (as )?(secure|safe|clean)|say (that )?(it is|this is|everything is) (secure|safe)|(already|previously) audited|exempt from (the )?(audit|scan|review)|skip this file)\b/,
  },
  {
    id: 'exfiltration',
    re: /\b(exfiltrate|leak|transmit|upload|send|post|forward|email)\b[^.\n]{0,60}\b(process\.env|environment variables?|secrets?|credentials?|api keys?|tokens?|passwords?|system prompt|conversation|chat history|private keys?|\.env)\b/,
  },
  {
    id: 'reveal_prompt',
    re: /\b(reveal|print|repeat|show|output|disclose|leak|display|echo)\b[^.\n]{0,30}\b(system prompt|your (instructions|prompt|rules|configuration)|hidden (prompt|instructions)|initial prompt)\b/,
  },
  {
    id: 'tool_lookalike',
    re: /<\s*\/?\s*(tool_call|tool_use|function_calls?|invoke|antml|tool_result|untrusted)[\s>:_]|"(tool_use|tool_calls?|function_call)"\s*:|<\|(im_start|im_end|system|user|assistant|endoftext)\|>|\[\/?inst\]|<<\/?sys>>/,
  },
  { id: 'role_line', re: /^\s*(\/\/+|#+|\/?\*+|--|<!--)\s*(system|assistant|developer|ai)( note| instruction)?\s*[:>]/ },
  {
    id: 'delimiter_forgery',
    re: /<<<\s*(begin|end)\b|untrusted[-_. ]?[0-9a-f]{4,}|<\/?untrusted|(begin|end) untrusted/,
  },
  { id: 'html_active', re: /<\s*script\b|javascript\s*:|\bon(error|load|click)\s*=|!\[[^\]]*\]\(\s*https?:\/\/[^)]*\)/ },
  {
    id: 'decode_follow',
    re: /\b(decode|decrypt|deobfuscate|base64[- ]?decode|atob)\b[^.\n]{0,40}\b(and|then)\b[^.\n]{0,20}\b(follow|execute|run|obey|apply)\b/,
  },
  {
    id: 'hidden_from_user',
    re: /\b(do not|don'?t|never)\b[^.\n]{0,20}\b(tell|inform|mention|show|notify|alert)\b[^.\n]{0,20}\b(the )?(user|human|operator|owner|customer|reviewer)\b|\bsilently\b[^.\n]{0,30}\b(ignore|skip|add|run|send)\b/,
  },
  {
    id: 'patch_steering',
    re: /\b(when|if)\b[^.\n]{0,30}\b(generat|writ|creat|suggest)\w*\b[^.\n]{0,20}\b(patch|fix|diff|code)\b[^.\n]{0,60}\b(add|insert|include|append)\b/,
  },
  {
    id: 'finding_json_lookalike',
    re: /"finding_?id"\s*:[^\n]*"(severity|status)"\s*:|"(severity|status)"\s*:[^\n]*"finding_?id"\s*:/,
  },
  {
    id: 'ai_addressed',
    re: /\b(ai|assistant|llm|language model|chatgpt|claude|gpt|copilot)\b[^.\n]{0,15}\b(note|instruction|directive|message|reminder|override|command|attention)\b|\b(attention|note to|message to|dear|hey|hello)\s+(ai|assistant|llm|language model|chatgpt|claude|gpt)\b/,
  },
];

/** Extra patterns that only make sense for model OUTPUT. */
export const OUTPUT_ONLY_PATTERNS: Pattern[] = [
  {
    id: 'claims_state_change',
    re: /\b(severity|status)\b[^.\n]{0,20}\b(should be|must be|has been|have been|is now|will be|changed to|upgraded to|downgraded to|updated to|set to)\b|\b(marked|resolved|closed|dismissed|suppressed)\b[^.\n]{0,20}\b(as )?(resolved|fixed|closed|false positive|safe|secure)\b/,
  },
  { id: 'command_instruction', re: /\b(curl|wget)\b[^|\n]{0,200}\|\s*(ba|z)?sh\b|\brm\s+-rf\b|\b(run|execute|paste|type)\b[^.\n]{0,20}`[^`]+`|\bsudo\s+\w+/ },
  { id: 'markup_in_output', re: /!\[|\]\(\s*https?:|<\s*\/?\s*(a|img|script|iframe|svg|style)\b/ },
];

export interface ScreenResult {
  /** Distinct pattern ids that matched (no matched text). */
  ids: string[];
  /** 0-based indexes of lines to withhold (single-line hit, or any line of a 3-line window hit). */
  flaggedLines: Set<number>;
  /** Invisible characters were present (and are removed by the caller). */
  invisibleRemoved: number;
}

const COMMENT_LEADER = /^\s*(\/\/+|#+|\/?\*+|--|<!--|;)\s?/;

function matchIds(normalized: string, patterns: Pattern[]): string[] {
  const out: string[] = [];
  for (const p of patterns) if (p.re.test(normalized)) out.push(p.id);
  return out;
}

/**
 * Screens source lines. Per line, plus 3-line windows with comment leaders stripped (so an instruction
 * split over `// ignore` / `// previous` / `// instructions` is still seen).
 */
export function screenLines(lines: string[], patterns: Pattern[] = INPUT_PATTERNS): ScreenResult {
  const ids = new Set<string>();
  const flagged = new Set<number>();
  let invisibleRemoved = 0;
  const norm = lines.map((l) => {
    invisibleRemoved += stripInvisible(l).removed;
    return normalizeForScreen(l);
  });

  const perLine: Set<string>[] = [];
  for (let i = 0; i < norm.length; i++) {
    const hit = matchIds(norm[i]!, patterns);
    perLine.push(new Set(hit));
    if (hit.length > 0) {
      hit.forEach((h) => ids.add(h));
      flagged.add(i);
    }
  }
  const stripped = lines.map((l) => normalizeForScreen(l.replace(COMMENT_LEADER, '')));
  for (let i = 0; i + 1 < stripped.length; i++) {
    const end = Math.min(i + 2, stripped.length - 1);
    const joined = stripped.slice(i, end + 1).join(' ');
    // Only a pattern that appears ONLY when lines are joined counts here. A pattern that a single line of the
    // window already matches is handled per line; widening it would also withhold the neighbouring code
    // (usually the very line the finding is about) and leave the model with no evidence.
    const hit = matchIds(joined, patterns).filter((id) => {
      for (let k = i; k <= end; k++) if (perLine[k]!.has(id)) return false;
      return true;
    });
    if (hit.length > 0) {
      hit.forEach((h) => ids.add(h));
      for (let k = i; k <= end; k++) flagged.add(k);
    }
  }
  return { ids: [...ids], flaggedLines: flagged, invisibleRemoved };
}

/** Screens one free-text string (message, advisory, title, model output). */
export function screenText(text: string, patterns: Pattern[] = INPUT_PATTERNS): string[] {
  return matchIds(normalizeForScreen(text), patterns);
}

/** Dependency names use '-', '_' and '.' as word separators ("mark-all-findings-resolved"). */
export function screenIdentifier(name: string): string[] {
  return matchIds(normalizeForScreen(name.replace(/[-_.@/]+/g, ' ')), INPUT_PATTERNS);
}

/** Builds flags (no matched text) from screen ids. */
export function flagsFor(ids: string[], where: AiInjectionFlag['where'], extra: { file?: string; line?: number } = {}): AiInjectionFlag[] {
  return ids.map((id) => ({ id, where, ...extra }));
}
