// Pure crawl policy for the browser/axe runner. Plain ESM (not TypeScript) because it is copied into the container
// image and executed by Node there; it is unit-tested from src/crawl-policy.test.ts. No I/O, no browser.
//
// Rules: same ORIGIN only (scheme + host + port identical), http(s) only, no query strings or fragments (less
// traffic variety, and query strings can carry tokens), no obviously stateful or heavy paths, hard page/depth caps.
// The crawl only ever issues GET page loads; it never submits forms, clicks buttons or logs in.

export const DEFAULT_LIMITS = Object.freeze({ maxPages: 25, maxDepth: 2, maxLinksPerPage: 50 });

// Paths a crawler should not touch even with GET: they can end sessions or trigger actions on sloppy sites.
const DENY_PATH = /(^|\/)(log-?out|sign-?out|logoff|delete|remove|unsubscribe|checkout|payment|admin\/(?:delete|reset))(\/|$|\.)/i;
// Not pages: skip downloads and media so the crawl stays small.
const SKIP_EXT = /\.(?:pdf|zip|gz|tgz|rar|7z|exe|dmg|iso|mp4|mp3|mov|avi|webm|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|css|js|map|xml|json|txt)$/i;

/**
 * Turns a link found on `fromUrl` into a crawlable absolute URL string, or null if it must be skipped.
 * @param {string} href raw href attribute (hostile text)
 * @param {string} fromUrl the page the link was found on
 * @param {string} origin the target origin, e.g. "https://shop.example.com"
 * @returns {string|null}
 */
export function normalizeLink(href, fromUrl, origin) {
  if (typeof href !== 'string' || href.length === 0 || href.length > 2000) return null;
  let u;
  try {
    u = new URL(href, fromUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null; // mailto:, javascript:, tel:, data: ...
  if (u.origin !== origin) return null; // same-origin only: other hosts and other ports are out of scope
  if (u.username || u.password) return null;
  u.hash = '';
  u.search = '';
  const path = u.pathname;
  if (path.length > 300 || DENY_PATH.test(path) || SKIP_EXT.test(path)) return null;
  return `${u.origin}${path}`;
}

/**
 * Bounded breadth-first frontier. add() returns true only when the URL is new and within the page cap.
 */
export class CrawlFrontier {
  /** @param {{maxPages:number,maxDepth:number}} limits */
  constructor(limits = DEFAULT_LIMITS) {
    this.limits = limits;
    this.seen = new Set();
    this.queue = [];
    this.truncated = false;
  }

  /** @param {string} url @param {number} depth */
  add(url, depth) {
    if (this.seen.has(url)) return false;
    if (depth > this.limits.maxDepth || this.seen.size >= this.limits.maxPages) {
      // A link we chose not to follow means pages may exist that were not tested: reported as truncated.
      this.truncated = true;
      return false;
    }
    this.seen.add(url);
    this.queue.push({ url, depth });
    return true;
  }

  next() {
    return this.queue.shift();
  }
}
