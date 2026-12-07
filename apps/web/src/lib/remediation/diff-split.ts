// Splits a (possibly multi-file) unified diff into per-file pieces for display. Plain strings only.
import { safeLine } from "./diff";

export interface FileDiff {
  path: string;
  additions: number;
  deletions: number;
  /** Text of this file's part of the diff, always ending with a newline. */
  diff: string;
}

const stripPrefix = (p: string): string =>
  p
    .replace(/\t.*$/, "")
    .replace(/^"/, "")
    .replace(/"$/, "")
    .replace(/^[ab]\//, "");

/**
 * A new file starts at `diff --git ...`, or at a `--- ` line followed by a `+++ ` line when the current piece already
 * has its own `--- ` line. Hunk line counts are not trusted. If there is no header at all, one piece named
 * `fallbackPath` is returned (when the diff is non-empty).
 */
export function splitDiffByFile(diff: string, fallbackPath = "patch"): FileDiff[] {
  const raw = diff.split(/\r?\n/);
  if (raw.length > 0 && raw[raw.length - 1] === "") raw.pop();
  if (raw.length === 0) return [];
  const groups: string[][] = [];
  let cur: string[] | null = null;
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i] as string;
    const isGit = line.startsWith("diff --git ");
    const isMinusHeader = line.startsWith("--- ") && (raw[i + 1] ?? "").startsWith("+++ ");
    const curHasMinus = cur !== null && cur.some((l) => l.startsWith("--- "));
    if (cur === null || isGit || (isMinusHeader && curHasMinus)) {
      cur = [];
      groups.push(cur);
    }
    cur.push(line);
  }
  return groups.map((g, n) => {
    const plus = g.find((l) => l.startsWith("+++ "));
    const minus = g.find((l) => l.startsWith("--- "));
    const pick = plus && !plus.includes("/dev/null") ? plus.slice(4) : minus && !minus.includes("/dev/null") ? minus.slice(4) : "";
    const path = pick ? stripPrefix(pick) : n === 0 ? fallbackPath : `${fallbackPath} ${n + 1}`;
    let additions = 0;
    let deletions = 0;
    let inHunk = false;
    for (const l of g) {
      if (l.startsWith("@@")) inHunk = true;
      else if (inHunk && l.startsWith("+")) additions++;
      else if (inHunk && l.startsWith("-")) deletions++;
    }
    return { path: safeLine(path), additions, deletions, diff: `${g.join("\n")}\n` };
  });
}
