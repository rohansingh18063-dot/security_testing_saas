// Standards views (Phase 2, workstream D): "what do our checks say about each category of a standard".
//
// THIS IS NOT A COMPLIANCE REPORT. A category is 'assessed' only when at least one module that actually ran
// covers it (explicit table below), and even then only the checks of that module were applied. A category with
// zero findings is "no issues found in assessed scope", never "passed" or "compliant". A category nobody
// covers is 'not_assessed', which is different from "clean".
//
// Sources and honesty notes:
// - OWASP Top 10 2021 names and the CWE mapping come from standards.ts (the official CWE lists, limited to the
//   CWEs we emit). The 2021 edition is still the current numbered edition as far as we know; verify before
//   relabelling it.
// - OWASP API Security Top 10 2023: category names from OWASP's published list. The CWE mapping for it below is
//   OURS (built from the category descriptions, small on purpose), NOT an official OWASP CWE list. Review it.
// - The coverage table lists what the implemented modules DO check today. Add a module here only when it ships
//   and its rules really address the category. Planned modules (02, 11, ...) are deliberately absent.

import { z } from 'zod';
import { getModuleInfo } from './modules.js';
import { standardsForCwe } from './standards.js';

export const STANDARD_KEYS = ['owasp_top10_2021', 'owasp_api_top10_2023'] as const;
export type StandardKey = (typeof STANDARD_KEYS)[number];

export function isStandardKey(v: string): v is StandardKey {
  return (STANDARD_KEYS as readonly string[]).includes(v);
}

export interface StandardCategory {
  id: string;
  name: string;
}

export interface StandardInfo {
  key: StandardKey;
  name: string;
  categories: StandardCategory[];
}

export const STANDARDS: Record<StandardKey, StandardInfo> = {
  owasp_top10_2021: {
    key: 'owasp_top10_2021',
    name: 'OWASP Top 10 (2021)',
    categories: [
      { id: 'A01', name: 'Broken Access Control' },
      { id: 'A02', name: 'Cryptographic Failures' },
      { id: 'A03', name: 'Injection' },
      { id: 'A04', name: 'Insecure Design' },
      { id: 'A05', name: 'Security Misconfiguration' },
      { id: 'A06', name: 'Vulnerable and Outdated Components' },
      { id: 'A07', name: 'Identification and Authentication Failures' },
      { id: 'A08', name: 'Software and Data Integrity Failures' },
      { id: 'A09', name: 'Security Logging and Monitoring Failures' },
      { id: 'A10', name: 'Server-Side Request Forgery' },
    ],
  },
  owasp_api_top10_2023: {
    key: 'owasp_api_top10_2023',
    name: 'OWASP API Security Top 10 (2023)',
    categories: [
      { id: 'API1', name: 'Broken Object Level Authorization' },
      { id: 'API2', name: 'Broken Authentication' },
      { id: 'API3', name: 'Broken Object Property Level Authorization' },
      { id: 'API4', name: 'Unrestricted Resource Consumption' },
      { id: 'API5', name: 'Broken Function Level Authorization' },
      { id: 'API6', name: 'Unrestricted Access to Sensitive Business Flows' },
      { id: 'API7', name: 'Server Side Request Forgery' },
      { id: 'API8', name: 'Security Misconfiguration' },
      { id: 'API9', name: 'Improper Inventory Management' },
      { id: 'API10', name: 'Unsafe Consumption of APIs' },
    ],
  },
};

/**
 * Which implemented modules cover which category, and in what way. `note` says plainly how limited the coverage
 * is; it is shown to the user. Built from the rule sets in rules/semgrep (js-ts, python), the secrets module,
 * the dependency module, the infrastructure module and the Phase 2 API inventory.
 */
interface Coverage {
  modules: string[];
  note: string;
}

const COVERAGE: Record<StandardKey, Record<string, Coverage>> = {
  owasp_top10_2021: {
    A01: { modules: ['01'], note: 'Only a few code rules apply (for example unvalidated redirects). Access-control logic itself is not assessed.' },
    A02: { modules: ['01'], note: 'Only weak password hashing rules apply. Encryption in transit and at rest is not assessed.' },
    A03: { modules: ['01'], note: 'Code rules for SQL, command, code and template injection and cross-site scripting.' },
    // A04 Insecure Design: no automated module can assess a design; intentionally not covered.
    A05: { modules: ['13'], note: 'Infrastructure files only (Docker, Terraform, Kubernetes, workflows). Application and server settings are not assessed.' },
    A06: { modules: ['05'], note: 'Known vulnerabilities in declared dependencies, from lockfiles and the vulnerability database in use.' },
    A07: { modules: ['06', '01'], note: 'Hard-coded credentials and secrets, and a few code rules (for example hard-coded signing keys). Login and session logic is not assessed.' },
    A08: { modules: ['01'], note: 'Only unsafe deserialization rules apply. Build and update integrity is not assessed.' },
    // A09 Logging and Monitoring: the logging module is not implemented yet.
    A10: { modules: ['01'], note: 'Code rules for requests built from user-controlled input.' },
  },
  owasp_api_top10_2023: {
    API7: { modules: ['01'], note: 'Code rules for server-side requests built from user-controlled input.' },
    API8: { modules: ['13'], note: 'Infrastructure files only. Configuration of the API itself is not assessed.' },
    API9: { modules: ['03'], note: 'The API inventory lists the endpoints found in code. It cannot see endpoints that are not in the uploaded code, so it is a partial inventory.' },
  },
};

/**
 * The same coverage seen from the module side: module id -> category ids it can assess (both standards).
 * Derived from the table above, so there is one source of truth.
 */
export const STANDARD_COVERAGE: Readonly<Record<string, readonly string[]>> = (() => {
  const out: Record<string, string[]> = {};
  for (const perStandard of Object.values(COVERAGE)) {
    for (const [category, cov] of Object.entries(perStandard)) {
      for (const m of cov.modules) (out[m] ??= []).push(category);
    }
  }
  for (const k of Object.keys(out)) out[k]!.sort();
  return out;
})();

// OWASP API Top 10 2023 mapping from CWE: OURS, intentionally small, see the file header.
const CWE_TO_API: Record<number, string> = {
  639: 'API1', // Authorization bypass through user-controlled key
  287: 'API2', // Improper authentication
  306: 'API2', // Missing authentication for critical function
  307: 'API2', // Improper restriction of excessive authentication attempts
  213: 'API3', // Exposure of sensitive information due to incompatible policies
  915: 'API3', // Improperly controlled modification of dynamically-determined object attributes (mass assignment)
  400: 'API4', // Uncontrolled resource consumption
  770: 'API4', // Allocation of resources without limits or throttling
  918: 'API7', // Server-side request forgery
};

function cweNumber(cwe: string): number | null {
  const m = /^\s*(?:CWE[-_ ]?)?(\d{1,5})\s*$/i.exec(cwe);
  return m ? Number(m[1]) : null;
}

/** Category ids (e.g. 'A03', 'API7') the given CWEs map to in the standard. Unmapped CWEs map to nothing. */
export function categoriesForCwe(standard: StandardKey, cwe: string[]): string[] {
  const ids = new Set<string>();
  if (standard === 'owasp_top10_2021') {
    for (const label of standardsForCwe(cwe).owaspTop10) {
      const m = /^(A\d{2}):/.exec(label);
      if (m) ids.add(m[1]!);
    }
  } else {
    for (const c of cwe) {
      const n = cweNumber(c);
      const id = n === null ? undefined : CWE_TO_API[n];
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

export interface StandardsViewCategory {
  id: string;
  name: string;
  assessment: 'assessed' | 'not_assessed';
  /** Findings (as passed in by the caller) whose CWEs map to this category. */
  findingCount: number;
  /** Plain-language explanation; always set. */
  reason: string | null;
}

export interface StandardsView {
  categories: StandardsViewCategory[];
  disclaimer: string;
}

export const STANDARDS_DISCLAIMER =
  'This view shows which categories our checks looked at and what they found. It is not a compliance report and does not mean you meet, or fail, the standard. "Assessed" means at least one check that covers part of the category ran; "no issues found" means none were found in that assessed scope, not that the category is secure. "Not assessed" means no check of ours covers it, so you still need other evidence.';

function moduleLabel(id: string): string {
  const info = getModuleInfo(id);
  return info ? `${info.name} (module ${id})` : `module ${id}`;
}

/**
 * Builds the view of one standard.
 * @param assessedModules ids of the modules that actually COMPLETED in the audit being viewed AND are implemented
 *   (the caller intersects with IMPLEMENTED_MODULES; a module that errored, was skipped or was not assessed must
 *   not be passed here).
 * @param findings the findings to count (callers pass the still-active ones); only `cwe` is used for mapping.
 * A category is 'assessed' only if at least one of its covering modules is in assessedModules.
 * Findings are always counted where their CWE maps, even in a category that is not assessed (they came from
 * another module's check); the reason text says so, so a count never sits next to a misleading "not assessed".
 */
export function standardsView(
  standardKey: StandardKey,
  assessedModules: string[],
  findings: { cwe: string[]; severity: string }[],
): StandardsView {
  const info = STANDARDS[standardKey];
  const ran = new Set(assessedModules);
  const counts = new Map<string, number>();
  for (const f of findings) {
    for (const id of categoriesForCwe(standardKey, f.cwe)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const categories = info.categories.map((cat): StandardsViewCategory => {
    const cov = COVERAGE[standardKey][cat.id];
    const findingCount = counts.get(cat.id) ?? 0;
    const ranHere = cov ? cov.modules.filter((m) => ran.has(m)) : [];
    if (cov && ranHere.length > 0) {
      return {
        id: cat.id,
        name: cat.name,
        assessment: 'assessed',
        findingCount,
        reason: `Assessed in part by ${ranHere.map(moduleLabel).join(', ')}. ${cov.note}`,
      };
    }
    const extra =
      findingCount > 0
        ? ` ${findingCount} finding${findingCount === 1 ? '' : 's'} from other checks map to this category, but the category is not systematically assessed.`
        : '';
    if (cov) {
      return {
        id: cat.id,
        name: cat.name,
        assessment: 'not_assessed',
        findingCount,
        reason: `Not assessed in this audit: ${cov.modules.map(moduleLabel).join(' or ')} did not complete.${extra}`,
      };
    }
    return {
      id: cat.id,
      name: cat.name,
      assessment: 'not_assessed',
      findingCount,
      reason: `Not assessed: none of our checks cover this category yet.${extra}`,
    };
  });
  return { categories, disclaimer: STANDARDS_DISCLAIMER };
}

// -------------------------------------------------------------- API shape
export const StandardsQuerySchema = z
  .object({
    standard: z.enum(STANDARD_KEYS),
    projectId: z.string().uuid().optional(),
  })
  .strict();
export type StandardsQuery = z.infer<typeof StandardsQuerySchema>;

/**
 * Combines the views of several projects into one ("all projects"). Deliberately conservative: a category is
 * 'assessed' only if it was assessed in EVERY project included; findings are summed. A category assessed in only
 * some projects is shown as not_assessed with a reason that says so, so one well-covered project can never make
 * the whole organisation look covered.
 */
export function mergeStandardsViews(views: StandardsView[]): StandardsView {
  const first = views[0];
  if (!first) return { categories: [], disclaimer: STANDARDS_DISCLAIMER };
  if (views.length === 1) return first;
  const categories = first.categories.map((c, i): StandardsViewCategory => {
    const per = views.map((v) => v.categories[i]!);
    const assessedIn = per.filter((p) => p.assessment === 'assessed').length;
    const findingCount = per.reduce((n, p) => n + p.findingCount, 0);
    if (assessedIn === per.length) {
      return { id: c.id, name: c.name, assessment: 'assessed', findingCount, reason: `Assessed in all ${per.length} projects. ${per[0]!.reason ?? ''}`.trim() };
    }
    const why =
      assessedIn === 0
        ? (per[0]!.reason ?? 'Not assessed.')
        : `Assessed in only ${assessedIn} of ${per.length} projects, so it is shown as not assessed for all projects together.`;
    return { id: c.id, name: c.name, assessment: 'not_assessed', findingCount, reason: why };
  });
  return { categories, disclaimer: STANDARDS_DISCLAIMER };
}

/**
 * Wire format of GET /v1/security/standards. `projectId` null = all projects together (see mergeStandardsViews).
 * `asOf` = when the OLDEST audit behind the view finished; null when no included project has a finished audit
 * (then `categories` is empty and the page shows an empty state, never an all-clear).
 */
export interface StandardsViewResponse {
  standard: StandardKey;
  standardName: string;
  projectId: string | null;
  asOf: string | null;
  categories: StandardsViewCategory[];
  /** Projects included in the view, and projects left out because they have no finished audit. */
  projectsIncluded: number;
  projectsWithoutAudit: number;
  /** True when some project had more active findings than the API counts (cap). */
  findingsTruncated: boolean;
  disclaimer: string;
}
