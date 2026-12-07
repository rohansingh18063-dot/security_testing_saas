import { describe, expect, it } from 'vitest';
// @ts-ignore plain ESM file shipped into the container image, no type declarations
import { CrawlFrontier, normalizeLink } from '../playwright-axe/crawl-policy.mjs';

// Written (not run). The crawl policy is the same-origin + caps boundary of the browser runner.
const ORIGIN = 'https://shop.example.com';
const FROM = 'https://shop.example.com/a/b';

describe('normalizeLink', () => {
  it('resolves relative links and strips query and fragment', () => {
    expect(normalizeLink('../c?token=FAKE#x', FROM, ORIGIN)).toBe('https://shop.example.com/c');
    expect(normalizeLink('/products/1', FROM, ORIGIN)).toBe('https://shop.example.com/products/1');
  });

  it('rejects other hosts, other ports, other schemes and userinfo', () => {
    expect(normalizeLink('https://evil.example.net/x', FROM, ORIGIN)).toBeNull();
    expect(normalizeLink('https://shop.example.com:8443/x', FROM, ORIGIN)).toBeNull();
    expect(normalizeLink('http://shop.example.com/x', FROM, ORIGIN)).toBeNull(); // scheme change = other origin
    expect(normalizeLink('//evil.example.net/x', FROM, ORIGIN)).toBeNull();
    expect(normalizeLink('https://user:pw@shop.example.com/x', FROM, ORIGIN)).toBeNull();
    for (const bad of ['javascript:alert(1)', 'mailto:a@b.c', 'tel:123', 'data:text/html,x', '']) {
      expect(normalizeLink(bad, FROM, ORIGIN)).toBeNull();
    }
  });

  it('skips stateful paths and non-page files', () => {
    for (const p of ['/logout', '/account/sign-out', '/cart/checkout', '/unsubscribe', '/files/report.pdf', '/img/a.png', '/app.js']) {
      expect(normalizeLink(p, FROM, ORIGIN)).toBeNull();
    }
    expect(normalizeLink('/blog/logout-policy-explained', FROM, ORIGIN)).not.toBeNull(); // word boundary, not substring
  });

  it('rejects absurdly long hrefs', () => {
    expect(normalizeLink('/' + 'a'.repeat(3000), FROM, ORIGIN)).toBeNull();
  });
});

describe('CrawlFrontier', () => {
  it('dedupes and enforces the page cap, marking the crawl truncated', () => {
    const f = new CrawlFrontier({ maxPages: 3, maxDepth: 2 });
    expect(f.add('https://shop.example.com/', 0)).toBe(true);
    expect(f.add('https://shop.example.com/', 0)).toBe(false);
    expect(f.add('https://shop.example.com/a', 1)).toBe(true);
    expect(f.add('https://shop.example.com/b', 1)).toBe(true);
    expect(f.truncated).toBe(false);
    expect(f.add('https://shop.example.com/c', 1)).toBe(false);
    expect(f.truncated).toBe(true);
  });

  it('enforces the depth cap', () => {
    const f = new CrawlFrontier({ maxPages: 10, maxDepth: 1 });
    expect(f.add('https://shop.example.com/deep', 2)).toBe(false);
    expect(f.truncated).toBe(true);
  });

  it('is breadth first', () => {
    const f = new CrawlFrontier({ maxPages: 10, maxDepth: 2 });
    f.add('https://shop.example.com/1', 0);
    f.add('https://shop.example.com/2', 1);
    expect(f.next().url).toBe('https://shop.example.com/1');
    expect(f.next().url).toBe('https://shop.example.com/2');
    expect(f.next()).toBeUndefined();
  });
});
