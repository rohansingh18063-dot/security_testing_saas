// Pure display helpers for the projects pages (no React, unit-tested).

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** Human size using 1024 steps, e.g. 1536 -> "1.5 KB". Invalid input -> "unknown". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "unknown";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // Whole bytes and values >= 100 need no decimals; otherwise one.
  const text = unit === 0 || value >= 100 ? Math.round(value).toString() : value.toFixed(1).replace(/\.0$/, "");
  return `${text} ${UNITS[unit]}`;
}

/** First `length` characters of a hex hash (default 12); shorter input is returned whole. */
export function formatShortHash(hash: string, length = 12): string {
  return hash.length <= length ? hash : hash.slice(0, length);
}

/** Locale date+time for an ISO string; falls back to the raw text if unparsable. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** Upload statuses that mean the server is still working (drives polling). */
export const IN_PROGRESS_STATUSES = ["uploaded", "validating"] as const;

export function isInProgress(status: string | undefined | null): boolean {
  return status === "uploaded" || status === "validating";
}
