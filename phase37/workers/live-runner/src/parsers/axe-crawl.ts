import type { LivePage, NormalizedFinding } from '@audit/shared';
import { CRAWL_LIMITS, MAX_PAGES_PER_RESULT } from '@audit/shared';
import { cleanText, num, safePath } from '../text.js';

/**
 * Pure parser for the crawl report written by playwright-axe/entrypoint.mjs. That file is OUR format (the container
 * runs Playwright and axe-core and writes this summary), so the shape is under our control:
 *   { "axeVersion": "4.x", "startedAt": ISO, "truncated": bool,
 *     "pages": [ { "url": "...", "depth": 0, "status": 200,
 *                  "axe": null | { "violations": [ { "id", "impact", "help", "tags": [], "nodes": N } ] },
 *                  "error": null | "load_timeout" | ... } ] }
 * The entrypoint already drops axe `nodes[].html` and `target` (page markup can hold personal data); this parser
 * never reads them even if present.
 *
 * Honest scope: only pages the bounded same-origin crawl reached are covered; automated axe checks find roughly a
 * third of real accessibility problems at best, so "no violations" means "none found by automated rules on the pages
 * visited", never "accessible". The UI and findings say so.
 */

export const AXE_SCANNER = 'playwright-axe';

export interface ParsedAxeCrawl {
  ok: boolean;
  reasonCode?: 'not_json' | 'no_pages';
  toolVersion: string;
  pages: LivePage[];
  findings: NormalizedFinding[];
  /** The crawl hit the page cap or depth cap: untested pages may exist. */
  truncated: boolean;
  pagesWithAxe: number;
  /** Requests the browser really sent (counted in the container; used for the lease's request cap). */
  requestsMade: number;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

// axe impact -> scanner-proposed severity. axe's 'critical' is a user-impact rating, kept below security 'critical'.
const IMPACT: Record<string, NormalizedFinding['severity']> = { critical: 'high', serious: 'medium', moderate: 'low', minor: 'info' };

export function parseAxeCrawl(raw: string | unknown, expectedOrigin: string): ParsedAxeCrawl {
  const base: ParsedAxeCrawl = { ok: false, toolVersion: 'unknown', pages: [], findings: [], truncated: false, pagesWithAxe: 0, requestsMade: 0 };
  let doc: unknown = raw;
  if (typeof raw === 'string') {
    try {
      doc = JSON.parse(raw);
    } catch {
      return { ...base, reasonCode: 'not_json' };
    }
  }
  if (!isRec(doc) || !Array.isArray(doc.pages)) return { ...base, reasonCode: 'not_json' };
  const toolVersion = cleanText(doc.axeVersion, 40) || 'unknown';

  const pages: LivePage[] = [];
  const seenPaths = new Set<string>();
  // Aggregate by rule id across pages: one finding per rule, listing how many pages and elements.
  const rules = new Map<string, { impact: string; help: string; tags: string[]; pages: Set<string>; nodes: number }>();

  for (const p of doc.pages) {
    if (!isRec(p) || typeof p.url !== 'string') continue;
    const path = safePath(p.url, expectedOrigin); // off-origin pages are dropped, never recorded
    if (path === null || seenPaths.has(path)) continue;
    if (pages.length >= Math.min(CRAWL_LIMITS.maxPages, MAX_PAGES_PER_RESULT)) break;
    seenPaths.add(path);
    const status = num(p.status);
    const depth = Math.min(Math.max(Math.trunc(num(p.depth) ?? 0), 0), 10);
    let axeViolations: number | null = null;
    let axeNodes: number | null = null;
    if (isRec(p.axe) && Array.isArray(p.axe.violations)) {
      axeViolations = 0;
      axeNodes = 0;
      for (const v of p.axe.violations) {
        if (!isRec(v) || typeof v.id !== 'string') continue;
        const id = v.id.replace(/[^a-z0-9-]/gi, '').slice(0, 80);
        if (!id) continue;
        const nodes = Math.max(0, Math.trunc(num(v.nodes) ?? 1));
        axeViolations++;
        axeNodes += nodes;
        const r = rules.get(id) ?? {
          impact: typeof v.impact === 'string' ? v.impact : 'minor',
          help: cleanText(v.help, 300),
          tags: Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === 'string' && /^[a-z0-9.]{1,30}$/i.test(t)).slice(0, 8) : [],
          pages: new Set<string>(),
          nodes: 0,
        };
        r.pages.add(path);
        r.nodes += nodes;
        rules.set(id, r);
      }
    }
    pages.push({
      pagePath: path,
      // 0 = no HTTP response (load failure). The page is still listed so coverage is honest.
      httpStatus: status !== null && status >= 0 && status <= 599 ? Math.trunc(status) : 0,
      depth,
      axeViolations,
      axeNodesAffected: axeNodes,
    });
  }
  if (pages.length === 0) return { ...base, toolVersion, reasonCode: 'no_pages' };

  const findings: NormalizedFinding[] = [];
  for (const [id, r] of rules) {
    const list = [...r.pages].slice(0, 5).join(', ');
    findings.push({
      scanner: AXE_SCANNER,
      scannerVersion: toolVersion,
      ruleId: `axe.${id}`,
      moduleId: '15',
      title: r.help || `Accessibility rule ${id}`,
      description:
        `Automated accessibility rule "${id}" failed on ${r.pages.size} page(s) (${r.nodes} element(s)), for example: ${list}. ` +
        `Automated rules find only part of all accessibility problems; this is a start, not a full review.` +
        (r.tags.length ? ` Tags: ${r.tags.join(', ')}.` : ''),
      severity: IMPACT[r.impact] ?? 'low',
      confidence: 'likely',
    });
  }
  return {
    ok: true,
    toolVersion,
    pages,
    findings,
    truncated: doc.truncated === true,
    pagesWithAxe: pages.filter((p) => p.axeViolations !== null).length,
    requestsMade: Math.min(Math.max(Math.trunc(num(doc.requestsMade) ?? 0), 0), 1_000_000),
  };
}
