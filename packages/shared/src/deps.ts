// Pure helpers for the Dependencies module (05): database freshness, version
// comparison, upgrade planning and licence classification. No I/O, never throws.
import type { Severity } from './finding.js';

// ---------------------------------------------------------------------------
// Vulnerability database freshness
// ---------------------------------------------------------------------------

export const DB_FRESH_DAYS = 3;
export const DB_STALE_DAYS = 7;

export type DbFreshnessLevel = 'fresh' | 'aging' | 'stale' | 'unknown';

const MS_PER_DAY = 86_400_000;

/**
 * Age of the vulnerability database relative to `nowIso`.
 * fresh <= 3 days, aging <= 7 days, stale > 7 days, unknown without a usable timestamp.
 * A timestamp in the future (clock skew) counts as age 0.
 */
export function dbFreshness(
  updatedAtIso: string | null,
  nowIso: string,
): { ageDays: number | null; level: DbFreshnessLevel } {
  if (!updatedAtIso) return { ageDays: null, level: 'unknown' };
  const updated = Date.parse(updatedAtIso);
  const now = Date.parse(nowIso);
  if (!Number.isFinite(updated) || !Number.isFinite(now)) return { ageDays: null, level: 'unknown' };
  const rawAge = Math.max(0, (now - updated) / MS_PER_DAY);
  const level: DbFreshnessLevel =
    rawAge <= DB_FRESH_DAYS ? 'fresh' : rawAge <= DB_STALE_DAYS ? 'aging' : 'stale';
  return { ageDays: Math.round(rawAge * 100) / 100, level };
}

// ---------------------------------------------------------------------------
// Version comparison
// ---------------------------------------------------------------------------

function cmp<T extends number | string>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Compare two non-negative integer strings of any length without precision loss. */
function cmpNumStr(a: string, b: string): number {
  const x = a.replace(/^0+(?=\d)/, '');
  const y = b.replace(/^0+(?=\d)/, '');
  if (x.length !== y.length) return x.length < y.length ? -1 : 1;
  return cmp(x, y);
}

/** Natural compare: digit runs numerically, other runs lexicographically (case-insensitive). */
function naturalCompare(a: string, b: string): number {
  const ta = a.toLowerCase().match(/\d+|\D+/g) ?? [];
  const tb = b.toLowerCase().match(/\d+|\D+/g) ?? [];
  const n = Math.max(ta.length, tb.length);
  for (let i = 0; i < n; i++) {
    const x = ta[i];
    const y = tb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xd = /^\d/.test(x);
    const yd = /^\d/.test(y);
    const c = xd && yd ? cmpNumStr(x, y) : cmp(x, y);
    if (c !== 0) return c;
  }
  return 0;
}

// --- npm / semver 2.0 (lenient: leading v, missing minor/patch) -------------

interface SemVer {
  core: string[];
  pre: string[];
}

const SEMVER_RE = /^[v=]?\s*(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function parseSemver(v: string): SemVer | null {
  const m = SEMVER_RE.exec(v.trim());
  if (!m) return null;
  return { core: m[1]!.split('.'), pre: m[2] ? m[2].split('.') : [] };
}

function compareSemver(a: SemVer, b: SemVer): number {
  const n = Math.max(a.core.length, b.core.length);
  for (let i = 0; i < n; i++) {
    const c = cmpNumStr(a.core[i] ?? '0', b.core[i] ?? '0');
    if (c !== 0) return c;
  }
  // A version without prerelease has higher precedence than one with.
  if (a.pre.length === 0 && b.pre.length === 0) return 0;
  if (a.pre.length === 0) return 1;
  if (b.pre.length === 0) return -1;
  const m = Math.max(a.pre.length, b.pre.length);
  for (let i = 0; i < m; i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return -1; // fewer identifiers = lower precedence
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    let c: number;
    if (xn && yn) c = cmpNumStr(x, y);
    else if (xn) c = -1; // numeric identifiers sort below alphanumeric ones
    else if (yn) c = 1;
    else c = cmp(x, y);
    if (c !== 0) return c;
  }
  return 0;
}

// --- PyPI / PEP 440 (lite) --------------------------------------------------

interface Pep440 {
  epoch: number;
  release: string[]; // trailing zeros stripped
  pre: [number, number]; // [rank, n]; rank -1 = dev-only (lowest), 9 = no pre-release
  post: number; // -1 = none
  dev: number; // Infinity = none
  local: string[] | null;
}

const PEP440_RE =
  /^(?:(\d+)!)?(\d+(?:\.\d+)*)(?:[-_.]?(alpha|a|beta|b|preview|pre|rc|c)[-_.]?(\d*))?(?:(?:-(\d+))|(?:[-_.]?(post|rev|r)[-_.]?(\d*)))?(?:[-_.]?(dev)[-_.]?(\d*))?(?:\+([a-z0-9]+(?:[-_.][a-z0-9]+)*))?$/;

function parsePep440(v: string): Pep440 | null {
  const m = PEP440_RE.exec(v.trim().toLowerCase().replace(/^v/, ''));
  if (!m) return null;
  const release = m[2]!.split('.');
  while (release.length > 1 && /^0+$/.test(release[release.length - 1]!)) release.pop();
  const hasPre = m[3] !== undefined;
  const hasPost = m[5] !== undefined || m[6] !== undefined;
  const hasDev = m[8] !== undefined;
  let pre: [number, number];
  if (hasPre) {
    const letter = m[3]!;
    const rank = letter === 'a' || letter === 'alpha' ? 0 : letter === 'b' || letter === 'beta' ? 1 : 2; // c/pre/preview/rc
    pre = [rank, m[4] ? Number(m[4]) : 0];
  } else if (!hasPost && hasDev) {
    pre = [-1, 0]; // 1.0.dev1 sorts before 1.0a1
  } else {
    pre = [9, 0];
  }
  const post = hasPost ? Number(m[5] ?? (m[7] || '0')) : -1;
  const dev = hasDev ? Number(m[9] || '0') : Infinity;
  const local = m[10] ? m[10].split(/[-_.]/) : null;
  return { epoch: m[1] ? Number(m[1]) : 0, release, pre, post, dev, local };
}

function comparePep440(a: Pep440, b: Pep440): number {
  let c = cmp(a.epoch, b.epoch);
  if (c !== 0) return c;
  const n = Math.max(a.release.length, b.release.length);
  for (let i = 0; i < n; i++) {
    c = cmpNumStr(a.release[i] ?? '0', b.release[i] ?? '0');
    if (c !== 0) return c;
  }
  c = cmp(a.pre[0], b.pre[0]) || cmp(a.pre[1], b.pre[1]);
  if (c !== 0) return c;
  c = cmp(a.post, b.post);
  if (c !== 0) return c;
  c = cmp(a.dev, b.dev);
  if (c !== 0) return c;
  // Local segments: absent < present; numeric segments > alphanumeric ones.
  if (!a.local && !b.local) return 0;
  if (!a.local) return -1;
  if (!b.local) return 1;
  const m = Math.max(a.local.length, b.local.length);
  for (let i = 0; i < m; i++) {
    const x = a.local[i];
    const y = b.local[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    c = xn && yn ? cmpNumStr(x, y) : xn ? 1 : yn ? -1 : cmp(x, y);
    if (c !== 0) return c;
  }
  return 0;
}

function isPypi(ecosystem: string): boolean {
  const e = String(ecosystem).toLowerCase();
  return e === 'pypi' || e === 'pip';
}

/**
 * Compare two versions of a package. Returns -1, 0 or 1.
 * npm: semver 2.0 precedence; pypi: PEP 440 ordering; anything else (or an unparseable
 * version) falls back to a natural lexicographic compare. Never throws.
 */
export function compareVersions(ecosystem: string, a: string, b: string): number {
  try {
    const sa = String(a ?? '');
    const sb = String(b ?? '');
    const eco = String(ecosystem ?? '').toLowerCase();
    if (eco === 'npm') {
      const pa = parseSemver(sa);
      const pb = parseSemver(sb);
      if (pa && pb) return compareSemver(pa, pb);
    } else if (isPypi(eco)) {
      const pa = parsePep440(sa);
      const pb = parsePep440(sb);
      if (pa && pb) return comparePep440(pa, pb);
    }
    return naturalCompare(sa, sb);
  } catch {
    return 0;
  }
}

export type BumpKind = 'major' | 'minor' | 'patch' | 'unknown';

/**
 * Size of the jump from `from` to `to`. 'unknown' when either version cannot be parsed
 * or `to` is not strictly newer. For pypi an epoch change counts as major.
 */
export function bumpKind(ecosystem: string, from: string, to: string): BumpKind {
  try {
    if (compareVersions(ecosystem, to, from) <= 0) return 'unknown';
    let a: string[];
    let b: string[];
    if (isPypi(ecosystem)) {
      const pa = parsePep440(String(from));
      const pb = parsePep440(String(to));
      if (!pa || !pb) return 'unknown';
      if (pa.epoch !== pb.epoch) return 'major';
      a = pa.release;
      b = pb.release;
    } else {
      const pa = parseSemver(String(from));
      const pb = parseSemver(String(to));
      if (!pa || !pb) return 'unknown';
      a = pa.core;
      b = pb.core;
    }
    if (cmpNumStr(a[0] ?? '0', b[0] ?? '0') !== 0) return 'major';
    if (cmpNumStr(a[1] ?? '0', b[1] ?? '0') !== 0) return 'minor';
    return 'patch';
  } catch {
    return 'unknown';
  }
}

// ---------------------------------------------------------------------------
// Upgrade plan
// ---------------------------------------------------------------------------

export interface UpgradePlanItem {
  ecosystem: string;
  name: string;
  installedVersion: string;
  recommendedVersion: string | null;
  fixesCount: number;
  maxSeverity: Severity;
  bump: BumpKind;
  advisoryIds: string[];
  note: string;
}

export interface UpgradePlanInput {
  ruleId: string;
  severity: Severity;
  package: { ecosystem: string; name: string; installedVersion: string; fixedVersion?: string | null };
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const sevRank = (s: string): number => SEVERITY_RANK[s] ?? 4;

/**
 * Trivy may list several fixed versions for one advisory ("1.2.9, 2.0.3": one per
 * maintained branch). Pick the lowest candidate newer than the installed version,
 * preferring the same major line so the suggested upgrade is the smallest safe jump.
 */
function pickFix(ecosystem: string, installed: string, fixedRaw: string): string | null {
  const candidates = fixedRaw
    .split(/[,;]|\s\|\|\s/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && compareVersions(ecosystem, s, installed) > 0);
  if (candidates.length === 0) return null;
  candidates.sort((x, y) => compareVersions(ecosystem, x, y));
  const same = candidates.find((c) => bumpKind(ecosystem, installed, c) !== 'major');
  return same ?? candidates[0]!;
}

/**
 * One item per installed package version. recommendedVersion is the highest fix needed
 * across that package's advisories, so a single upgrade resolves every advisory that has
 * a published fix. Sorted by max severity, then fixesCount desc, then name.
 */
export function buildUpgradePlan(findings: UpgradePlanInput[]): UpgradePlanItem[] {
  interface Group {
    ecosystem: string;
    name: string;
    installedVersion: string;
    maxSev: Severity;
    ids: Set<string>;
    fixedIds: Set<string>;
    fixes: string[];
  }
  const groups = new Map<string, Group>();
  for (const f of findings ?? []) {
    const p = f?.package;
    if (!p) continue;
    const key = JSON.stringify([p.ecosystem, p.name, p.installedVersion]);
    let g = groups.get(key);
    if (!g) {
      g = {
        ecosystem: p.ecosystem,
        name: p.name,
        installedVersion: p.installedVersion,
        maxSev: f.severity,
        ids: new Set(),
        fixedIds: new Set(),
        fixes: [],
      };
      groups.set(key, g);
    }
    if (sevRank(f.severity) < sevRank(g.maxSev)) g.maxSev = f.severity;
    g.ids.add(f.ruleId);
    if (p.fixedVersion) {
      const fix = pickFix(p.ecosystem, p.installedVersion, p.fixedVersion);
      if (fix) {
        g.fixedIds.add(f.ruleId);
        g.fixes.push(fix);
      }
    }
  }

  const items: UpgradePlanItem[] = [];
  for (const g of groups.values()) {
    let recommended: string | null = null;
    for (const fx of g.fixes) {
      if (recommended === null || compareVersions(g.ecosystem, fx, recommended) > 0) recommended = fx;
    }
    const unfixed = g.ids.size - g.fixedIds.size;
    const bump = recommended ? bumpKind(g.ecosystem, g.installedVersion, recommended) : 'unknown';
    let note: string;
    if (recommended === null) {
      note = 'No fixed version published yet';
    } else {
      note = `Upgrading to ${recommended} fixes ${g.fixedIds.size} advisor${g.fixedIds.size === 1 ? 'y' : 'ies'}`;
      if (unfixed > 0) note += `; ${unfixed} more ha${unfixed === 1 ? 's' : 've'} no published fix yet`;
      if (bump === 'major') note += '. Major version change: check for breaking changes';
    }
    items.push({
      ecosystem: g.ecosystem,
      name: g.name,
      installedVersion: g.installedVersion,
      recommendedVersion: recommended,
      fixesCount: g.fixedIds.size,
      maxSeverity: g.maxSev,
      bump,
      advisoryIds: [...g.ids].sort(),
      note,
    });
  }
  items.sort(
    (a, b) =>
      sevRank(a.maxSeverity) - sevRank(b.maxSeverity) ||
      b.fixesCount - a.fixesCount ||
      cmp(a.name, b.name) ||
      cmp(a.ecosystem, b.ecosystem) ||
      cmp(a.installedVersion, b.installedVersion),
  );
  return items;
}

// ---------------------------------------------------------------------------
// Licences (summary only, not legal advice)
// ---------------------------------------------------------------------------

export type LicenseCategory =
  | 'permissive'
  | 'weak_copyleft'
  | 'strong_copyleft'
  | 'network_copyleft'
  | 'public_domain'
  | 'proprietary_or_unknown';

export const LICENSE_CATEGORIES: readonly LicenseCategory[] = [
  'public_domain',
  'permissive',
  'weak_copyleft',
  'strong_copyleft',
  'network_copyleft',
  'proprietary_or_unknown',
];

const CATEGORY_LABEL: Record<LicenseCategory, string> = {
  permissive: 'Permissive',
  weak_copyleft: 'Weak copyleft',
  strong_copyleft: 'Strong copyleft',
  network_copyleft: 'Network copyleft',
  public_domain: 'Public domain',
  proprietary_or_unknown: 'Unknown or proprietary',
};

/** Restrictiveness order used to resolve AND (max) and OR (min, ignoring unknown). */
const CATEGORY_RANK: Record<LicenseCategory, number> = {
  public_domain: 0,
  permissive: 1,
  weak_copyleft: 2,
  strong_copyleft: 3,
  network_copyleft: 4,
  proprietary_or_unknown: 5,
};

function classifyId(raw: string): LicenseCategory {
  let id = raw.trim().toLowerCase();
  if (!id) return 'proprietary_or_unknown';
  id = id.replace(/\+$/, '').replace(/-or-later$/, '').replace(/-only$/, '');
  if (id === 'noassertion' || id === 'none' || id.startsWith('licenseref-') || id === 'unlicensed') {
    return 'proprietary_or_unknown';
  }
  if (/^(cc0|unlicense|wtfpl|public[- ]?domain)/.test(id)) return 'public_domain';
  if (/^agpl|^sspl/.test(id)) return 'network_copyleft';
  if (/^lgpl|^mpl|^epl|^cddl|^cpl|^ms-rl|^cecill-c/.test(id)) return 'weak_copyleft';
  if (/^gpl|^eupl|^cc-by-sa|^osl|^cecill/.test(id)) return 'strong_copyleft';
  if (
    /^(mit|apache|bsd|isc|zlib|0bsd|bsl|python|psf|x11|postgresql|curl|ncsa|artistic|cc-by|blueoak|unicode|ofl|libpng|boost)/.test(
      id,
    )
  ) {
    return 'permissive';
  }
  return 'proprietary_or_unknown';
}

type Tok = { t: 'lp' } | { t: 'rp' } | { t: 'op'; v: 'or' | 'and' | 'with' } | { t: 'id'; v: string };

function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  for (const w of s.replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split(/\s+/)) {
    if (!w) continue;
    const l = w.toLowerCase();
    if (w === '(') out.push({ t: 'lp' });
    else if (w === ')') out.push({ t: 'rp' });
    else if (l === 'or' || l === 'and' || l === 'with') out.push({ t: 'op', v: l });
    else out.push({ t: 'id', v: w });
  }
  return out;
}

/** Recursive-descent SPDX expression evaluator; returns null when the text is not a valid expression. */
function evalExpression(toks: Tok[]): LicenseCategory | null {
  let pos = 0;
  const peek = (): Tok | undefined => toks[pos];

  const orCat = (cats: LicenseCategory[]): LicenseCategory => {
    const known = cats.filter((c) => c !== 'proprietary_or_unknown');
    if (known.length === 0) return 'proprietary_or_unknown';
    return known.reduce((x, y) => (CATEGORY_RANK[y] < CATEGORY_RANK[x] ? y : x));
  };
  const andCat = (cats: LicenseCategory[]): LicenseCategory =>
    cats.reduce((x, y) => (CATEGORY_RANK[y] > CATEGORY_RANK[x] ? y : x));

  function parseOr(): LicenseCategory | null {
    const parts: LicenseCategory[] = [];
    const first = parseAnd();
    if (first === null) return null;
    parts.push(first);
    for (let t = peek(); t && t.t === 'op' && t.v === 'or'; t = peek()) {
      pos++;
      const next = parseAnd();
      if (next === null) return null;
      parts.push(next);
    }
    return orCat(parts);
  }
  function parseAnd(): LicenseCategory | null {
    const parts: LicenseCategory[] = [];
    const first = parseWith();
    if (first === null) return null;
    parts.push(first);
    for (let t = peek(); t && t.t === 'op' && t.v === 'and'; t = peek()) {
      pos++;
      const next = parseWith();
      if (next === null) return null;
      parts.push(next);
    }
    return andCat(parts);
  }
  function parseWith(): LicenseCategory | null {
    const atom = parseAtom();
    if (atom === null) return null;
    const t = peek();
    if (t && t.t === 'op' && t.v === 'with') {
      pos++;
      const ex = peek();
      if (!ex || ex.t !== 'id') return null;
      pos++; // exception text is ignored: it never makes a licence stricter
    }
    return atom;
  }
  function parseAtom(): LicenseCategory | null {
    const t = peek();
    if (!t) return null;
    if (t.t === 'lp') {
      pos++;
      const inner = parseOr();
      if (inner === null) return null;
      const close = peek();
      if (!close || close.t !== 'rp') return null;
      pos++;
      return inner;
    }
    if (t.t === 'id') {
      pos++;
      return classifyId(t.v);
    }
    return null;
  }

  const result = parseOr();
  return result !== null && pos === toks.length ? result : null;
}

/** Classify a licence id or SPDX expression. Never throws. */
export function classifyLicense(spdx: string): { category: LicenseCategory; label: string } {
  let category: LicenseCategory = 'proprietary_or_unknown';
  try {
    const text = String(spdx ?? '').trim();
    if (text) {
      const toks = tokenize(text);
      const parsed = evalExpression(toks);
      if (parsed !== null) category = parsed;
      // A malformed expression (dangling OR, unbalanced parenthesis) stays unknown.
      // Plain free text without operators (e.g. "Apache 2.0") is treated as one id.
      else if (!toks.some((t) => t.t !== 'id')) category = classifyId(text.replace(/\s+/g, '-'));
    }
  } catch {
    category = 'proprietary_or_unknown';
  }
  return { category, label: CATEGORY_LABEL[category] };
}

export interface LicenseSummary {
  items: { license: string; category: string; count: number }[];
  byCategory: Record<string, number>;
  unknownCount: number;
  copyleftCount: number;
}

const UNKNOWN_LICENSE = 'NOASSERTION';

/**
 * Summarise licences across packages. `items` counts packages per licence string;
 * `byCategory` counts packages per category. When a package lists several licences
 * it is counted under the most restrictive one (conservative; the list is not
 * guaranteed to be alternatives). Packages with no licence count as unknown.
 */
export function summarizeLicenses(packages: { licenses: string[] }[]): LicenseSummary {
  const byCategory: Record<string, number> = {};
  for (const c of LICENSE_CATEGORIES) byCategory[c] = 0;
  const itemCounts = new Map<string, { category: string; count: number }>();
  let unknownCount = 0;
  let copyleftCount = 0;

  for (const pkg of packages ?? []) {
    const raw = Array.isArray(pkg?.licenses) ? pkg.licenses : [];
    const licenses = [...new Set(raw.map((l) => String(l ?? '').trim()).filter((l) => l.length > 0))];
    if (licenses.length === 0) licenses.push(UNKNOWN_LICENSE);

    let worst: LicenseCategory = 'public_domain';
    for (const lic of licenses) {
      const { category } = classifyLicense(lic);
      const entry = itemCounts.get(lic);
      if (entry) entry.count++;
      else itemCounts.set(lic, { category, count: 1 });
      if (CATEGORY_RANK[category] > CATEGORY_RANK[worst]) worst = category;
    }
    byCategory[worst] = (byCategory[worst] ?? 0) + 1;
    if (worst === 'proprietary_or_unknown') unknownCount++;
    else if (worst === 'weak_copyleft' || worst === 'strong_copyleft' || worst === 'network_copyleft') {
      copyleftCount++;
    }
  }

  const items = [...itemCounts.entries()]
    .map(([license, v]) => ({ license, category: v.category, count: v.count }))
    .sort((a, b) => b.count - a.count || cmp(a.license, b.license));
  return { items, byCategory, unknownCount, copyleftCount };
}
