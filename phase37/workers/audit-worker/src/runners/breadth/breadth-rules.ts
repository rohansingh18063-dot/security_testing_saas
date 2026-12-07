/**
 * Catalogue of the T2 "breadth" Semgrep rules (rules/semgrep/breadth/{java,go}). The Semgrep container returns every
 * finding with a rule id only; the module (02 / 11 / 19) a finding belongs to is decided HERE, by rule id, not by
 * anything in the scanned code. A rule id that is not in this table maps to null and the caller must keep it in
 * module 01 (AppSec) or drop it: it never lands in a T2 module by guess.
 *
 * breadth-rules.test.ts checks this table against the YAML files on disk, so adding a rule without a row (or a row
 * without a rule, fixtures and metadata.module) fails the test.
 */

export type BreadthModuleId = '02' | '11' | '19';
export type BreadthLanguage = 'java' | 'go';

export interface BreadthRule {
  ruleId: string;
  moduleId: BreadthModuleId;
  language: BreadthLanguage;
  /** Framework the rule is written for, or 'stdlib'. */
  framework: string;
  /** true when the matched line may contain a credential: the adapter must not put it in evidence. */
  evidenceUnsafe: boolean;
}

export const BREADTH_RULES: readonly BreadthRule[] = [
  // 02 Authentication & Authorization
  { ruleId: 'audit-java-spring-csrf-disabled', moduleId: '02', language: 'java', framework: 'spring-security', evidenceUnsafe: false },
  { ruleId: 'audit-java-spring-permit-all-any-request', moduleId: '02', language: 'java', framework: 'spring-security', evidenceUnsafe: false },
  { ruleId: 'audit-java-spring-noop-password-encoder', moduleId: '02', language: 'java', framework: 'spring-security', evidenceUnsafe: false },
  { ruleId: 'audit-java-jwt-hardcoded-key', moduleId: '02', language: 'java', framework: 'jwt', evidenceUnsafe: true },
  { ruleId: 'audit-java-weak-hash-md5-sha1', moduleId: '02', language: 'java', framework: 'stdlib', evidenceUnsafe: false },
  { ruleId: 'audit-go-jwt-hardcoded-secret', moduleId: '02', language: 'go', framework: 'jwt', evidenceUnsafe: true },
  { ruleId: 'audit-go-insecure-cookie-flags', moduleId: '02', language: 'go', framework: 'net-http', evidenceUnsafe: false },
  { ruleId: 'audit-go-weak-hash-password', moduleId: '02', language: 'go', framework: 'stdlib', evidenceUnsafe: false },
  // 11 Error handling & logging
  { ruleId: 'audit-java-print-stack-trace', moduleId: '11', language: 'java', framework: 'stdlib', evidenceUnsafe: false },
  { ruleId: 'audit-java-exception-message-in-response', moduleId: '11', language: 'java', framework: 'spring', evidenceUnsafe: false },
  { ruleId: 'audit-java-log-sensitive-variable', moduleId: '11', language: 'java', framework: 'slf4j', evidenceUnsafe: true },
  { ruleId: 'audit-go-error-detail-to-client', moduleId: '11', language: 'go', framework: 'net-http', evidenceUnsafe: false },
  { ruleId: 'audit-go-log-sensitive-variable', moduleId: '11', language: 'go', framework: 'stdlib', evidenceUnsafe: true },
  // 19 Reliability & Availability
  { ruleId: 'audit-java-empty-catch-block', moduleId: '19', language: 'java', framework: 'stdlib', evidenceUnsafe: false },
  { ruleId: 'audit-java-resttemplate-no-timeout', moduleId: '19', language: 'java', framework: 'spring', evidenceUnsafe: false },
  { ruleId: 'audit-go-http-server-no-timeouts', moduleId: '19', language: 'go', framework: 'net-http', evidenceUnsafe: false },
  { ruleId: 'audit-go-http-client-no-timeout', moduleId: '19', language: 'go', framework: 'net-http', evidenceUnsafe: false },
];

const BY_ID: ReadonlyMap<string, BreadthRule> = new Map(BREADTH_RULES.map((r) => [r.ruleId, r]));

/**
 * Semgrep reports check_id as the rule id, sometimes prefixed with the config path
 * ("rules.semgrep.breadth.java.audit-java-..."). Only the last dot-separated segment is compared.
 */
export function breadthRuleOf(checkId: string): BreadthRule | null {
  if (typeof checkId !== 'string' || checkId.length === 0 || checkId.length > 300) return null;
  const last = checkId.slice(checkId.lastIndexOf('.') + 1);
  return BY_ID.get(last) ?? null;
}

/** Module a breadth rule's findings belong to, or null for any other rule id. */
export function moduleForBreadthRule(checkId: string): BreadthModuleId | null {
  return breadthRuleOf(checkId)?.moduleId ?? null;
}

/** Splits findings (anything with a ruleId) into per-module buckets; findings of other rules go to `rest`. */
export function partitionByBreadthModule<T extends { ruleId: string }>(findings: readonly T[]): {
  byModule: Record<BreadthModuleId, T[]>;
  rest: T[];
} {
  const byModule: Record<BreadthModuleId, T[]> = { '02': [], '11': [], '19': [] };
  const rest: T[] = [];
  for (const f of findings) {
    const m = moduleForBreadthRule(f.ruleId);
    if (m) byModule[m].push(f);
    else rest.push(f);
  }
  return { byModule, rest };
}

/** True when this rule's matched source line must never be copied into evidence (credential-bearing). */
export function breadthEvidenceUnsafe(checkId: string): boolean {
  // Unknown rules are treated as unsafe: when in doubt, no source line is stored.
  return breadthRuleOf(checkId)?.evidenceUnsafe ?? true;
}
