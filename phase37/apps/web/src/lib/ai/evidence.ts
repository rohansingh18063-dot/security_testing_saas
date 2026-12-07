// Evidence references: file + line range + snippet hash. No snippet text is ever
// shown (it could hold secrets); the link opens the code location instead.

import type { AiAnnotationDto } from "@audit/shared";

export type EvidenceRef = AiAnnotationDto["evidence"][number];

/** Relative, forward-slash paths only. Rejects absolute paths, "..", control chars and over-long values. */
export function isSafeEvidencePath(file: unknown): file is string {
  if (typeof file !== "string" || file.length === 0 || file.length > 500) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F\\]/.test(file)) return false;
  if (file.startsWith("/") || /^[A-Za-z]:/.test(file)) return false;
  return !file.split("/").some((seg) => seg === "..");
}

function validLine(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 10_000_000;
}

/**
 * Link to the code location. It targets the finding detail page, whose Evidence
 * section shows file and line; the query params let that page highlight the
 * range. Returns null for an unsafe reference so it renders as plain text.
 */
export function buildEvidenceHref(findingId: string | null | undefined, ref: EvidenceRef): string | null {
  if (!findingId || !isSafeEvidencePath(ref.file) || !validLine(ref.startLine) || !validLine(ref.endLine)) return null;
  const end = Math.max(ref.startLine, ref.endLine);
  const qs = new URLSearchParams({ file: ref.file, startLine: String(ref.startLine), endLine: String(end) });
  return `/findings/${encodeURIComponent(findingId)}?${qs.toString()}#evidence`;
}

export function evidenceLabel(ref: EvidenceRef): string {
  const file = typeof ref.file === "string" ? ref.file.slice(0, 200) : "unknown file";
  if (!validLine(ref.startLine)) return file;
  const end = validLine(ref.endLine) ? Math.max(ref.startLine, ref.endLine) : ref.startLine;
  return end === ref.startLine ? `${file}:${ref.startLine}` : `${file}:${ref.startLine}-${end}`;
}

/** Short hash for display, or null when it does not look like a hex digest. */
export function shortHash(hash: unknown): string | null {
  return typeof hash === "string" && /^[a-f0-9]{8,128}$/i.test(hash) ? hash.slice(0, 8) : null;
}
