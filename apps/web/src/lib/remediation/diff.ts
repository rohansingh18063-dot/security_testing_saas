// Unified-diff parsing for display. Output is plain strings only: the viewer
// renders them as React text children (escaped), never as HTML.

export type DiffLineKind = "add" | "del" | "ctx" | "hunk" | "meta";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldNo: number | null;
  newNo: number | null;
}

/** Hard display caps so a huge or hostile diff cannot freeze the page. */
export const MAX_DIFF_LINES = 2000;
export const MAX_LINE_CHARS = 400;

// Bidirectional-override and zero-width characters can make code look different
// from what it is ("Trojan Source"). Shown as a visible marker instead.
const INVISIBLE = /[​-‏‪-‮⁦-⁩﻿]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

// Layer-4 style backstop: the API redacts before sending, but if a secret-shaped
// token still arrives it is hidden here. Obviously incomplete by design; the
// server is the real control. TODO(pin on first install): share the detector list
// with @audit/shared masking once the barrel exposes it.
const SECRET_SHAPES: readonly RegExp[] = [
  /AKIA[0-9A-Z]{16}/,
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /sk_(live|test)_[A-Za-z0-9]{10,}/,
  /xox[abprs]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
];

export const HIDDEN_LINE_TEXT = "[line hidden: it looks like a secret]";

/** Makes one diff line safe to show: no invisible tricks, no secrets, bounded length. */
export function safeLine(raw: string): string {
  if (SECRET_SHAPES.some((re) => re.test(raw))) return HIDDEN_LINE_TEXT;
  let s = raw.replace(CONTROL, "�").replace(INVISIBLE, "�");
  if (s.length > MAX_LINE_CHARS) s = `${s.slice(0, MAX_LINE_CHARS)} [line shortened]`;
  return s;
}

/** True when a line was altered or hidden by safeLine (so the UI can say so). */
export function wasAltered(raw: string): boolean {
  return safeLine(raw) !== raw;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * Parses a unified diff. Unknown lines are kept as meta so nothing is dropped
 * silently. Returns `truncated` when the line cap was hit.
 */
export function parseUnifiedDiff(diff: string): { lines: DiffLine[]; truncated: boolean } {
  const out: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  const raw = diff.split(/\r?\n/);
  // A trailing newline produces one empty element; drop only that one.
  if (raw.length > 0 && raw[raw.length - 1] === "") raw.pop();
  let truncated = false;
  for (let idx = 0; idx < raw.length; idx++) {
    const line = raw[idx] as string;
    if (out.length >= MAX_DIFF_LINES) {
      truncated = true;
      break;
    }
    const h = HUNK.exec(line);
    if (h) {
      oldNo = Number(h[1]);
      newNo = Number(h[2]);
      inHunk = true;
      out.push({ kind: "hunk", text: safeLine(line), oldNo: null, newNo: null });
      continue;
    }
    // A multi-file patch: a file header ends the previous hunk (hunk line counts are not trusted).
    if (inHunk && (line.startsWith("diff --git ") || (line.startsWith("--- ") && (raw[idx + 1] ?? "").startsWith("+++ ")))) {
      inHunk = false;
    }
    if (!inHunk) {
      out.push({ kind: "meta", text: safeLine(line), oldNo: null, newNo: null });
      continue;
    }
    const c = line[0];
    if (c === "+") {
      out.push({ kind: "add", text: safeLine(line.slice(1)), oldNo: null, newNo: newNo++ });
    } else if (c === "-") {
      out.push({ kind: "del", text: safeLine(line.slice(1)), oldNo: oldNo++, newNo: null });
    } else if (c === "\\") {
      out.push({ kind: "meta", text: safeLine(line), oldNo: null, newNo: null });
    } else {
      out.push({ kind: "ctx", text: safeLine(c === " " ? line.slice(1) : line), oldNo: oldNo++, newNo: newNo++ });
    }
  }
  return { lines: out, truncated };
}

export interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
  /** hunk / meta rows span both columns. */
  span?: DiffLine;
}

/** Pairs consecutive deletions with additions for the side-by-side view. */
export function toSplitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    if (l.kind === "hunk" || l.kind === "meta") {
      rows.push({ left: null, right: null, span: l });
      i++;
    } else if (l.kind === "ctx") {
      rows.push({ left: l, right: l });
      i++;
    } else {
      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      while (i < lines.length && lines[i]!.kind === "del") dels.push(lines[i++]!);
      while (i < lines.length && lines[i]!.kind === "add") adds.push(lines[i++]!);
      const n = Math.max(dels.length, adds.length);
      for (let k = 0; k < n; k++) rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return rows;
}
