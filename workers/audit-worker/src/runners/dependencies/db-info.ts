import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Reads the freshness of the Trivy vulnerability DB from the cache directory that
 * scripts/trivy-update-db fills: <cacheDir>/db/trivy.db and <cacheDir>/db/metadata.json.
 *
 * metadata.json fields as I know them from Trivy (unverified against the pinned version):
 * { "Version": 2, "NextUpdate": "<ISO>", "UpdatedAt": "<ISO>", "DownloadedAt": "<ISO>" }.
 * Everything is parsed defensively: a missing or odd field becomes null, never a thrown error.
 */

export const METADATA_MAX_BYTES = 64 * 1024;

export interface TrivyDbInfo {
  /** False when <cacheDir>/db/trivy.db is absent: the scan must not run (vuln_db_missing). */
  present: boolean;
  /** ISO timestamps, or null when absent/unparseable (freshness is then 'unknown'). */
  updatedAt: string | null;
  downloadedAt: string | null;
  nextUpdate: string | null;
  version: number | null;
}

const EMPTY: TrivyDbInfo = { present: false, updatedAt: null, downloadedAt: null, nextUpdate: null, version: null };

function isoOrNull(v: unknown): string | null {
  if (typeof v !== 'string' || v.length === 0 || v.length > 64) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export async function readDbInfo(cacheDir: string): Promise<TrivyDbInfo> {
  const dbDir = join(cacheDir, 'db');
  try {
    const s = await stat(join(dbDir, 'trivy.db'));
    if (!s.isFile()) return EMPTY;
  } catch {
    return EMPTY;
  }

  const present: TrivyDbInfo = { ...EMPTY, present: true };
  let text: string;
  try {
    const metaPath = join(dbDir, 'metadata.json');
    const s = await stat(metaPath);
    if (!s.isFile() || s.size > METADATA_MAX_BYTES) return present;
    text = await readFile(metaPath, 'utf8');
  } catch {
    return present;
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return present;
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return present;
  const m = json as Record<string, unknown>;
  return {
    present: true,
    updatedAt: isoOrNull(m.UpdatedAt),
    downloadedAt: isoOrNull(m.DownloadedAt),
    nextUpdate: isoOrNull(m.NextUpdate),
    version: typeof m.Version === 'number' && Number.isInteger(m.Version) && m.Version >= 0 ? m.Version : null,
  };
}
