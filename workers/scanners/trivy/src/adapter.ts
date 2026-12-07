import type { AdapterContext, NormalizedFinding, ScannerAdapter, Severity } from '@audit/shared';
import { parseJsonInput, toRelativePath } from '../../src/paths.js';

/** Keep in sync with the version tag in ../Dockerfile (and its org.audit.scanner.version label). */
export const TRIVY_VERSION = '0.58.1';

// Shapes below are from Trivy 0.5x JSON output as I know it; every field is optional on purpose.
interface TrivyVulnerability {
  VulnerabilityID?: string;
  PkgName?: string;
  InstalledVersion?: string;
  FixedVersion?: string;
  Severity?: string;
  Title?: string;
  Description?: string;
  CweIDs?: string[];
  CVSS?: Record<string, { V3Score?: number; V2Score?: number }>;
  PrimaryURL?: string;
  References?: string[];
}

interface TrivyPackage {
  Name?: string;
  Version?: string;
  /** 'direct' | 'indirect' | 'root' | 'unknown' in recent Trivy versions; absent in older ones. */
  Relationship?: string;
  Licenses?: string[];
}

interface TrivyLicense {
  PkgName?: string;
  Name?: string;
}

interface TrivyResult {
  Target?: string;
  Class?: string;
  Type?: string;
  Packages?: TrivyPackage[] | null;
  Vulnerabilities?: TrivyVulnerability[] | null;
  Licenses?: TrivyLicense[] | null;
}

interface TrivyReport {
  Results?: TrivyResult[] | null;
}

export interface InventoryPackage {
  ecosystem: string;
  name: string;
  version: string;
  relationship: 'direct' | 'indirect' | 'unknown';
  licenses: string[];
  file: string;
}

export interface DetectedEcosystem {
  name: string;
  files: string[];
}

const SEVERITY_MAP: Record<string, Severity> = {
  CRITICAL: 'critical',
  HIGH: 'high',
  MEDIUM: 'medium',
  LOW: 'low',
  UNKNOWN: 'info',
};

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 1000;
const MAX_NAME = 214;
const MAX_VERSION = 128;
const MAX_FILE = 500;
const MAX_LICENSE = 100;
const MAX_LICENSES_PER_PACKAGE = 20;

function mapSeverity(s: string | undefined): Severity {
  return SEVERITY_MAP[(s ?? '').toUpperCase()] ?? 'info';
}

function normalizeCwe(id: string): string {
  return /^cwe-/i.test(id) ? 'CWE-' + id.slice(4) : `CWE-${id}`;
}

function cap(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Trivy result Type -> our ecosystem name. Unknown types are lowercased. */
function mapEcosystem(type: string | undefined): string {
  const t = (type ?? '').toLowerCase();
  switch (t) {
    case 'npm':
    case 'yarn':
    case 'pnpm':
    case 'node-pkg':
      return 'npm';
    case 'pip':
    case 'pipenv':
    case 'poetry':
    case 'uv':
    case 'python-pkg':
      return 'pypi';
    default:
      return t || 'unknown';
  }
}

function majorOf(v: string): string {
  return /^v?(\d+)/.exec(v.trim())?.[1] ?? '';
}

/**
 * Trivy joins every fixed branch into one string ("6.5.3, 6.6.1, 6.7.3"). The upgrade planner needs
 * one value per finding, so pick the first entry on the installed major line (the smallest
 * upgrade that stays compatible), else the first entry. Trivy lists them in ascending order as far
 * as I know; that is not verified.
 */
function pickFixedVersion(fixed: string | undefined, installed: string): string | null {
  if (!fixed) return null;
  const parts = fixed
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const major = majorOf(installed);
  const sameMajor = major ? parts.find((p) => majorOf(p) === major) : undefined;
  return cap(sameMajor ?? parts[0]!, MAX_VERSION);
}

function bestCvss(v: TrivyVulnerability): number | null {
  let best: number | null = null;
  if (v.CVSS && typeof v.CVSS === 'object') {
    for (const entry of Object.values(v.CVSS)) {
      for (const s of [entry?.V3Score, entry?.V2Score]) {
        if (typeof s === 'number' && Number.isFinite(s) && s >= 0 && s <= 10) {
          if (best === null || s > best) best = s;
        }
      }
    }
  }
  return best === null ? null : Math.round(best * 10) / 10;
}

/** Parse input without ever throwing; used by the inventory helpers. */
function safeReport(raw: string | object): TrivyResult[] {
  if (typeof raw === 'string' && raw.trim() === '') return [];
  let data: unknown;
  try {
    data = parseJsonInput(raw, 'trivy');
  } catch {
    return [];
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return [];
  const results = (data as TrivyReport).Results;
  return Array.isArray(results) ? results.filter((r) => r && typeof r === 'object') : [];
}

/** Result classes that describe packages in files (not secrets, config or licence-file scans). */
function isPackageResult(r: TrivyResult): boolean {
  const cls = (r.Class ?? '').toLowerCase();
  return cls === '' || cls === 'lang-pkgs' || cls === 'os-pkgs';
}

function relFile(r: TrivyResult, root: string): string {
  return cap(r.Target ? toRelativePath(str(r.Target), root) : '', MAX_FILE);
}

export const trivyAdapter: ScannerAdapter = {
  name: 'trivy',
  moduleId: '05',

  parse(rawOutput: string | object, ctx: AdapterContext): NormalizedFinding[] {
    if (typeof rawOutput === 'string' && rawOutput.trim() === '') return [];
    const data = parseJsonInput(rawOutput, 'trivy');
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('trivy: expected a JSON object with a Results array');
    }
    const results = (data as TrivyReport).Results;

    const findings: NormalizedFinding[] = [];
    for (const result of Array.isArray(results) ? results : []) {
      if (!result || typeof result !== 'object') continue;
      const file = result.Target ? relFile(result, ctx.targetRoot) : undefined;
      const ecosystem = mapEcosystem(result.Type);
      for (const v of Array.isArray(result.Vulnerabilities) ? result.Vulnerabilities : []) {
        if (!v || typeof v !== 'object') continue;
        const name = cap(str(v.PkgName) || 'unknown-package', MAX_NAME);
        const installed = cap(str(v.InstalledVersion) || 'unknown', MAX_VERSION);
        const id = cap(str(v.VulnerabilityID) || 'UNKNOWN', 100);
        const advisory = str(v.Title) || str(v.Description) || id;
        const fixedVersion = pickFixedVersion(str(v.FixedVersion), installed);
        const cwe = Array.isArray(v.CweIDs)
          ? v.CweIDs.filter((c) => typeof c === 'string' && c).map(normalizeCwe)
          : [];

        findings.push({
          scanner: 'trivy',
          scannerVersion: TRIVY_VERSION,
          ruleId: id,
          moduleId: '05',
          title: cap(`${name} ${installed}: ${advisory}`, MAX_TITLE),
          description: cap(str(v.Description) || advisory, MAX_DESCRIPTION),
          severity: mapSeverity(v.Severity),
          // The installed version comes from a lockfile and matches a published advisory.
          // Reachability of the vulnerable code is not checked.
          confidence: 'confirmed',
          file: file || undefined,
          cwe: cwe.length ? cwe : undefined,
          package: {
            ecosystem,
            name,
            installedVersion: installed,
            fixedVersion,
            advisoryIds: [id],
            cvssScore: bestCvss(v),
          },
          // No evidence snippet and no raw: the advisory data is public but needs no copy.
        });
      }
    }

    // Deterministic order regardless of Trivy's own ordering.
    findings.sort(
      (a, b) =>
        (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
        (a.file ?? '').localeCompare(b.file ?? '') ||
        (a.package?.name ?? '').localeCompare(b.package?.name ?? '') ||
        (a.package?.installedVersion ?? '').localeCompare(b.package?.installedVersion ?? '') ||
        a.ruleId.localeCompare(b.ruleId),
    );
    return findings;
  },
};

function addLicenses(target: string[], names: unknown[]): void {
  for (const n of names) {
    if (typeof n !== 'string') continue;
    const name = cap(n.trim(), MAX_LICENSE);
    if (name && !target.includes(name) && target.length < MAX_LICENSES_PER_PACKAGE) target.push(name);
  }
}

/**
 * Package inventory from Results[].Packages[] (needs `--list-all-pkgs`). Never throws.
 * Packages that carry their own Licenses[] keep them; see parseLicenses for the merge with
 * Results[].Licenses[]. Targets are made relative to /scan.
 */
export function parseInventory(raw: string | object, targetRoot = '/scan'): InventoryPackage[] {
  const out: InventoryPackage[] = [];
  const seen = new Set<string>();
  for (const r of safeReport(raw)) {
    if (!isPackageResult(r) || !Array.isArray(r.Packages)) continue;
    const ecosystem = mapEcosystem(r.Type);
    const file = relFile(r, targetRoot);
    for (const p of r.Packages) {
      if (!p || typeof p !== 'object') continue;
      const name = cap(str(p.Name), MAX_NAME);
      const version = cap(str(p.Version), MAX_VERSION);
      if (!name || !version) continue;
      const key = `${ecosystem}\u0000${name}\u0000${version}\u0000${file}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const rel = str(p.Relationship).toLowerCase();
      const licenses: string[] = [];
      if (Array.isArray(p.Licenses)) addLicenses(licenses, p.Licenses);
      out.push({
        ecosystem,
        name,
        version,
        // 'root' (the project itself) and anything unrecognised are reported as unknown.
        relationship: rel === 'direct' ? 'direct' : rel === 'indirect' ? 'indirect' : 'unknown',
        licenses,
        file,
      });
    }
  }
  return out;
}

/**
 * Inventory with Results[].Licenses[] (PkgName, Name) merged in by package name.
 * Licence results carry no version or ecosystem, so every package of that name receives them.
 */
export function parseLicenses(raw: string | object, targetRoot = '/scan'): InventoryPackage[] {
  const inventory = parseInventory(raw, targetRoot);
  const byName = new Map<string, string[]>();
  for (const r of safeReport(raw)) {
    if (!Array.isArray(r.Licenses)) continue;
    for (const l of r.Licenses) {
      if (!l || typeof l !== 'object') continue;
      const pkg = str(l.PkgName);
      const name = str(l.Name);
      if (!pkg || !name) continue;
      const list = byName.get(pkg) ?? [];
      addLicenses(list, [name]);
      byName.set(pkg, list);
    }
  }
  for (const p of inventory) {
    const extra = byName.get(p.name);
    if (extra) addLicenses(p.licenses, extra);
  }
  return inventory;
}

/**
 * Ecosystems Trivy reported a result for, with the files (lockfiles) it parsed.
 * A manifest without a lockfile does not appear here, which is how the worker detects
 * "detected but not assessed". Sorted for stable output. Never throws.
 */
export function ecosystemsFromResults(raw: string | object, targetRoot = '/scan'): DetectedEcosystem[] {
  const map = new Map<string, Set<string>>();
  for (const r of safeReport(raw)) {
    if (!isPackageResult(r) || (r.Class ?? '').toLowerCase() === 'os-pkgs') continue;
    const f = relFile(r, targetRoot);
    if (!f) continue; // a result without a target says nothing about a file
    const eco = mapEcosystem(r.Type);
    const files = map.get(eco) ?? new Set<string>();
    files.add(f);
    map.set(eco, files);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, files]) => ({ name, files: [...files].sort() }));
}
