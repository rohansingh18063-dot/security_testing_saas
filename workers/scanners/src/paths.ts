/**
 * Convert a path reported by a scanner into a path relative to the scanned root,
 * with forward slashes (the NormalizedFinding.file contract).
 * Pure string handling, no filesystem access. Handles POSIX and Windows-style roots.
 */
export function toRelativePath(file: string, targetRoot: string): string {
  const f = file.replace(/\\/g, '/');
  let root = targetRoot.replace(/\\/g, '/');
  while (root.length > 1 && root.endsWith('/')) root = root.slice(0, -1);

  let rel = f;
  const prefix = root === '/' ? '/' : root + '/';
  if (f.toLowerCase().startsWith(prefix.toLowerCase())) {
    rel = f.slice(prefix.length);
  } else if (f.toLowerCase() === root.toLowerCase()) {
    rel = '';
  }
  // Strip "./" and any leading slashes left over (path was relative to the root already).
  rel = rel.replace(/^(\.\/)+/, '').replace(/^\/+/, '');
  return rel;
}

/** Accept either a JSON string or an already-parsed value. Throws a clear error on bad JSON. */
export function parseJsonInput(rawOutput: string | object, scanner: string): unknown {
  if (typeof rawOutput !== 'string') return rawOutput;
  try {
    return JSON.parse(rawOutput);
  } catch {
    // The JSON.parse message can quote a piece of the input (for gitleaks: scanned content), so it is dropped.
    throw new Error(`${scanner}: output is not valid JSON`);
  }
}
