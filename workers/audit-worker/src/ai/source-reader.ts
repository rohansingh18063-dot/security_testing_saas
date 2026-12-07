import { lstat, readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { AI_CONTEXT_LIMITS } from '@audit/shared';
import { safeRelPath } from '../runners/quality/sanitize.js';

/** Result of reading one repo file for AI context. Reasons map to AiOmissionReason. */
export type SourceReadResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'unreadable' | 'too_large' | 'binary' | 'unsafe_path' };

export type SourceReader = (relPath: string) => Promise<SourceReadResult>;

/** Files that routinely hold credentials: never read for AI context, whatever the finding says. */
const SENSITIVE_FILE = /(^|\/)(\.env(\..*)?|\.npmrc|\.pypirc|\.netrc|id_(rsa|dsa|ecdsa|ed25519)|credentials|secrets?\.(json|ya?ml|toml)|[^/]*\.(pem|key|p12|pfx|jks|keystore))$/i;
// .env.example is the one documented-safe template; it is still hostile text, so it is NOT exempt from screening.
export function isSensitiveFilePath(relPath: string): boolean {
  return SENSITIVE_FILE.test(relPath) && !/(^|\/)\.env\.(example|sample|template)$/i.test(relPath);
}

/**
 * Reads files from an extracted workspace root. Refuses anything outside the root, symlinks, non-files,
 * oversize files and binaries (NUL byte). The workspace itself is already an untrusted, disposable dir.
 */
export function createWorkspaceReader(rootDir: string, maxBytes: number = AI_CONTEXT_LIMITS.maxFileBytes): SourceReader {
  const root = resolve(rootDir);
  return async (relPath) => {
    const safe = safeRelPath(relPath);
    if (!safe) return { ok: false, reason: 'unsafe_path' };
    const abs = resolve(root, safe);
    if (abs !== root && !abs.startsWith(root + sep)) return { ok: false, reason: 'unsafe_path' };
    try {
      const st = await lstat(abs); // lstat: a symlink is reported as a symlink, not followed
      if (!st.isFile()) return { ok: false, reason: 'unreadable' };
      if (st.size > maxBytes) return { ok: false, reason: 'too_large' };
      const buf = await readFile(abs);
      if (buf.includes(0)) return { ok: false, reason: 'binary' };
      return { ok: true, text: buf.toString('utf8') };
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
  };
}

/** In-memory reader (tests, and for callers that already hold file contents). */
export function createMemoryReader(files: Record<string, string>): SourceReader {
  return async (relPath) => {
    const safe = safeRelPath(relPath);
    if (!safe) return { ok: false, reason: 'unsafe_path' };
    const text = Object.prototype.hasOwnProperty.call(files, safe) ? files[safe] : undefined;
    if (text === undefined) return { ok: false, reason: 'unreadable' };
    if (text.length > AI_CONTEXT_LIMITS.maxFileBytes) return { ok: false, reason: 'too_large' };
    return { ok: true, text };
  };
}
