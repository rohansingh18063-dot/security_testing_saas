// Pure ingestion rules shared by the ZIP validator and the GitHub tree check (Phase 2, workstream A).
//
// SOURCE OF TRUTH NOTE: these functions are copies of the ones in
// workers/ingest-sandbox/src/checks.ts (read at staging time), kept behaviourally identical so a repository
// tree and a ZIP are judged by the same path, limit, collision and hashing rules. The only intended
// difference is the UTF-8 length helper (TextEncoder instead of Buffer, because this package is also
// bundled for the browser). workers/ingest-sandbox/src/ingest-rules-parity.test.ts fails if the two drift.
// Follow-up for the integrator (optional): make checks.ts re-export these and delete its copies.
import type { IngestLimits, RejectionCode } from './ingest.js';

export interface IngestViolation {
  code: RejectionCode;
  /** Plain-language detail. Never contains file contents. */
  detail: string;
  /** Path the problem was found at (already made safe to print). */
  entry?: string;
}

/** Directory/file names we never keep. Matched case-insensitively on any path segment. */
export const EXCLUDED_SEGMENTS: readonly string[] = ['.git', 'node_modules', '__macosx'];
export const EXCLUDED_BASENAMES: readonly string[] = ['.ds_store'];

// C0 controls (incl. NUL), DEL, C1 controls, and bidi override/isolate characters used for filename spoofing.
const FORBIDDEN_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;
const FORBIDDEN_CHARS_G = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;

const utf8Length = (s: string): number => new TextEncoder().encode(s).length;

/** Makes a path safe to put in a message: control chars become '?', length capped. */
export function safeLabel(raw: string): string {
  const cleaned = raw.replace(FORBIDDEN_CHARS_G, '?');
  return cleaned.length > 200 ? `${cleaned.slice(0, 200)}...` : cleaned;
}

export type NormalizeResult =
  | { ok: true; name: string; isDirectory: boolean }
  | { ok: false; violation: IngestViolation };

/**
 * Validates and canonicalises a path to a relative, forward-slash path.
 * Rejects NUL/control chars, absolute paths, drive letters, '..' segments and backslash separators.
 * '.' segments and duplicate slashes are dropped ('./a//b' -> 'a/b').
 */
export function normalizeEntryName(raw: string): NormalizeResult {
  const entry = safeLabel(raw);
  const fail = (code: RejectionCode, detail: string): NormalizeResult => ({
    ok: false,
    violation: { code, detail, entry },
  });

  if (raw.length === 0) return fail('invalid_filename', 'An entry has an empty name.');
  if (FORBIDDEN_CHARS.test(raw)) {
    return fail('invalid_filename', 'A file name contains control or invisible characters.');
  }

  const slashed = raw.replace(/\\/g, '/');
  if (slashed.startsWith('/') || /^[A-Za-z]:/.test(slashed)) {
    return fail('absolute_path', 'A file path is absolute (it starts with / or a drive letter).');
  }
  const segments = slashed.split('/');
  if (segments.includes('..')) {
    return fail('path_traversal', 'A file path tries to climb out of the project folder (..).');
  }
  if (raw.includes('\\')) {
    return fail('invalid_filename', 'A file name contains a backslash. Use / as the path separator.');
  }

  const kept = segments.filter((s) => s !== '' && s !== '.');
  if (kept.length === 0) return fail('invalid_filename', 'An entry has an empty name.');
  return { ok: true, name: kept.join('/'), isDirectory: slashed.endsWith('/') };
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/** Names that are unsafe or ambiguous on Windows hosts (reserved device names, trailing dot/space, < > : " | ? *). */
export function checkWindowsNames(name: string): IngestViolation | null {
  for (const seg of name.split('/')) {
    const base = seg.split('.')[0]!.replace(/[ ]+$/, '');
    if (WINDOWS_RESERVED.test(base)) {
      return { code: 'invalid_filename', detail: 'A file name is a reserved Windows device name (such as CON, NUL or AUX).', entry: safeLabel(name) };
    }
    if (/[. ]$/.test(seg)) {
      return { code: 'invalid_filename', detail: 'A file name ends with a dot or a space.', entry: safeLabel(name) };
    }
    if (/[<>:"|?*]/.test(seg)) {
      return { code: 'invalid_filename', detail: 'A file name contains a character that is not allowed on Windows (< > : " | ? *).', entry: safeLabel(name) };
    }
  }
  return null;
}

/** Number of path segments: 'a/b/c.txt' -> 3. */
export function pathDepth(name: string): number {
  return name.split('/').length;
}

/** Depth, total length and per-segment length limits (lengths in UTF-8 bytes, the filesystem's unit). */
export function checkPathLimits(name: string, limits: IngestLimits): IngestViolation | null {
  const entry = safeLabel(name);
  if (pathDepth(name) > limits.maxPathDepth) {
    return { code: 'path_too_deep', detail: `A path is nested more than ${limits.maxPathDepth} folders deep.`, entry };
  }
  if (utf8Length(name) > limits.maxPathLength) {
    return { code: 'path_too_long', detail: `A path is longer than ${limits.maxPathLength} characters.`, entry };
  }
  for (const seg of name.split('/')) {
    if (utf8Length(seg) > limits.maxNameLength) {
      return { code: 'path_too_long', detail: `A file or folder name is longer than ${limits.maxNameLength} characters.`, entry };
    }
  }
  return null;
}

/** Key used to detect names that would collide on a case-insensitive / normalising filesystem. */
export function collisionKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

/**
 * Detects name collisions: same name twice, names differing only by case or Unicode normalisation,
 * and a file that is also used as a folder ('a' and 'a/b'). Repeated directory entries are allowed.
 */
export class CollisionTracker {
  private readonly files = new Set<string>();
  private readonly dirs = new Set<string>();

  add(name: string, isDirectory: boolean): IngestViolation | null {
    const key = collisionKey(name);
    const parts = key.split('/');
    const ancestors: string[] = [];
    for (let i = 1; i < parts.length; i++) ancestors.push(parts.slice(0, i).join('/'));

    const bad = (): IngestViolation => ({
      code: 'name_collision',
      detail: 'Two entries would end up with the same name (names are compared ignoring case and accents).',
      entry: safeLabel(name),
    });

    if (ancestors.some((a) => this.files.has(a))) return bad();
    if (isDirectory) {
      if (this.files.has(key)) return bad();
      this.dirs.add(key);
    } else {
      if (this.files.has(key) || this.dirs.has(key)) return bad();
      this.files.add(key);
    }
    for (const a of ancestors) this.dirs.add(a);
    return null;
  }
}

/** Why an entry is skipped (never kept), or null. Returns the reason key used in excludedReasons. */
export function excludeReason(name: string): string | null {
  const segments = name.split('/');
  for (const seg of segments) {
    const lower = seg.toLowerCase();
    if (EXCLUDED_SEGMENTS.includes(lower)) return lower === '__macosx' ? '__MACOSX' : lower;
  }
  const base = (segments[segments.length - 1] ?? '').toLowerCase();
  if (EXCLUDED_BASENAMES.includes(base)) return '.DS_Store';
  return null;
}

/** Plain code-point order, identical in every runtime (do not use localeCompare). */
export function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The text whose sha256 is the contentHash: lines 'path\0sha256hex\n', sorted by path.
 * The caller hashes it (node:crypto in workers). ZIP snapshots and GitHub snapshots use this same text,
 * so two snapshots with the same files have the same hash whatever their source.
 */
export function contentHashInput(files: readonly { path: string; sha256: string }[]): string {
  return [...files]
    .sort((a, b) => comparePaths(a.path, b.path))
    .map((f) => `${f.path}\0${f.sha256}\n`)
    .join('');
}
