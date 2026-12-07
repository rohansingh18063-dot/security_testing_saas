// Browser crawl + axe accessibility check for ONE verified target. Runs inside the hardened container only.
// Inputs (env, from the host runner): TARGET_ORIGIN, TARGET_HOST, PINNED_IP, CRAWL_MAX_PAGES, CRAWL_MAX_DEPTH,
// CRAWL_MAX_REQUESTS (the lease's total request cap, a hard stop), CRAWL_MAX_RPS.
// Output: /out/axe-crawl.json in the shape documented at src/parsers/axe-crawl.ts.
//
// Safety: GET page loads only; never submits forms, clicks, or signs in; same-origin only (see crawl-policy.mjs);
// every request not to the target origin is aborted in the browser (page.route) in addition to the network rules;
// axe `nodes[].html` and selectors are DROPPED before writing, because page markup can contain personal data.
// API names used (chromium.launch, newContext, route, goto, AxeBuilder.analyze) are documented Playwright and
// @axe-core/playwright APIs. TODO(pin on first install): verify against the pinned versions.
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { CrawlFrontier, DEFAULT_LIMITS, normalizeLink } from './crawl-policy.mjs';

const ORIGIN = process.env.TARGET_ORIGIN ?? '';
const HOST = process.env.TARGET_HOST ?? '';
const IP = process.env.PINNED_IP ?? '';
if (!/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(ORIGIN) || !/^[a-z0-9.-]+$/.test(HOST) || !/^[0-9a-fA-F:.]+$/.test(IP)) {
  console.error('refused: bad target environment');
  process.exit(2);
}
const clampInt = (v, d, min, max) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isInteger(n) ? Math.min(Math.max(n, min), max) : d;
};
const limits = {
  maxPages: clampInt(process.env.CRAWL_MAX_PAGES, DEFAULT_LIMITS.maxPages, 1, DEFAULT_LIMITS.maxPages),
  maxDepth: clampInt(process.env.CRAWL_MAX_DEPTH, DEFAULT_LIMITS.maxDepth, 0, DEFAULT_LIMITS.maxDepth),
  maxLinksPerPage: DEFAULT_LIMITS.maxLinksPerPage,
};
const MAX_REQUESTS = clampInt(process.env.CRAWL_MAX_REQUESTS, 100, 1, 5000);
const MAX_RPS = clampInt(process.env.CRAWL_MAX_RPS, 2, 1, 20);
const PAGE_TIMEOUT_MS = 20_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  headless: true,
  // --no-sandbox: the container is the sandbox (see the Dockerfile note). The resolver rule maps ONLY the target host
  // to the pinned IP and makes every other name unresolvable.
  args: ['--no-sandbox', '--disable-dev-shm-usage', `--host-resolver-rules=MAP ${HOST} ${IP},MAP * ~NOTFOUND`],
});
const context = await browser.newContext({
  userAgent: 'AuditPlatformCheck/1.0 (+owner-authorised accessibility check)',
  javaScriptEnabled: true,
  acceptDownloads: false,
  serviceWorkers: 'block',
});

let requestsMade = 0;
let budgetExhausted = false;
// Count and filter EVERY request the page makes (document, scripts, images, XHR), not only the navigations.
await context.route('**/*', async (route) => {
  const url = route.request().url();
  let origin = '';
  try {
    origin = new URL(url).origin;
  } catch {
    /* fall through to abort */
  }
  if (origin !== ORIGIN) return route.abort('blockedbyclient');
  if (requestsMade >= MAX_REQUESTS) {
    budgetExhausted = true;
    return route.abort('blockedbyclient');
  }
  requestsMade += 1;
  return route.continue();
});

const frontier = new CrawlFrontier(limits);
frontier.add(`${ORIGIN}/`, 0);
const pages = [];
const page = await context.newPage();
let axeVersion = 'unknown';
let lastNavAt = 0;

while (!budgetExhausted) {
  const item = frontier.next();
  if (!item) break;
  // Pace page loads so the page-level rate stays under the cap (subresources add to it; MAX_REQUESTS is the hard stop).
  const wait = lastNavAt + 1000 / MAX_RPS - Date.now();
  if (wait > 0) await sleep(wait);
  lastNavAt = Date.now();

  const entry = { url: item.url, depth: item.depth, status: 0, axe: null, error: null };
  try {
    const resp = await page.goto(item.url, { waitUntil: 'load', timeout: PAGE_TIMEOUT_MS });
    entry.status = resp ? resp.status() : 0;
    // A redirect to another origin cannot load (route aborts it); a same-origin redirect lands on page.url().
    if (new URL(page.url()).origin !== ORIGIN) throw new Error('left_origin');
    const result = await new AxeBuilder({ page }).analyze();
    axeVersion = result.testEngine?.version ?? axeVersion;
    // Keep only rule id, impact, help text, tags and a COUNT of elements. Drop html and selectors.
    entry.axe = {
      violations: result.violations.map((v) => ({
        id: v.id,
        impact: v.impact ?? 'minor',
        help: v.help,
        tags: v.tags,
        nodes: v.nodes.length,
      })),
    };
    if (item.depth < limits.maxDepth) {
      const hrefs = await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')));
      for (const h of hrefs.slice(0, limits.maxLinksPerPage)) {
        const next = normalizeLink(h, item.url, ORIGIN);
        if (next) frontier.add(next, item.depth + 1);
      }
    }
  } catch (e) {
    // Fixed codes only; the exception text could contain page content.
    entry.error = e instanceof Error && e.name === 'TimeoutError' ? 'load_timeout' : 'load_failed';
  }
  pages.push(entry);
}

await browser.close();
await writeFile(
  '/out/axe-crawl.json',
  JSON.stringify({
    axeVersion,
    startedAt: new Date().toISOString(),
    // Not everything was visited: cap, depth or request budget stopped the crawl.
    truncated: frontier.truncated || budgetExhausted || frontier.queue.length > 0,
    requestsMade,
    pages,
  }),
);
process.exit(0);
