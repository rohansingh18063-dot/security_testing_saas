// Pure client-side pre-check for a chosen ZIP. This is a convenience only: the
// API and the ingest sandbox re-check everything (never trust the browser).

export interface PrecheckLimits {
  maxZipBytes: number;
}

export type PrecheckResult =
  | { ok: true }
  | { ok: false; reason: "wrong_extension" | "empty" | "too_large"; message: string };

/** Minimal shape so tests need no DOM `File`. */
export interface FileLike {
  name: string;
  size: number;
}

export function formatBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 1) return `${Math.round(mb)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function precheckFile(file: FileLike, limits: PrecheckLimits): PrecheckResult {
  if (!/\.zip$/i.test(file.name)) {
    return {
      ok: false,
      reason: "wrong_extension",
      message: `"${file.name}" is not a .zip file. Compress your project folder into a ZIP and choose that file.`,
    };
  }
  if (file.size <= 0) {
    return {
      ok: false,
      reason: "empty",
      message: `"${file.name}" is empty (0 bytes). Choose a ZIP that contains your project files.`,
    };
  }
  if (file.size > limits.maxZipBytes) {
    return {
      ok: false,
      reason: "too_large",
      message: `"${file.name}" is ${formatBytes(file.size)}, which is over the ${formatBytes(limits.maxZipBytes)} limit. Remove build output and dependency folders (such as node_modules) and try again.`,
    };
  }
  return { ok: true };
}
