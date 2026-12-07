// Pure helpers for the Code quality page (module 09). No React; unit-tested.
// File and function names come from scanned repositories: they are only ever shown as plain text.

import type { CodeQualityDto } from "@audit/shared";
import type { Outcome } from "../OutcomeBadge";

export type ListState<T> =
  /** The check that produces this list did not pass, so an empty list means nothing (never "none found"). */
  | { kind: "not_assessed"; outcome: Outcome }
  | { kind: "none" }
  | { kind: "items"; items: T[] };

/**
 * An empty list is only "none found" when the check that fills it actually passed.
 * Otherwise the page must say it was not assessed (the five states stay distinct).
 */
export function listState<T>(outcome: Outcome, items: readonly T[]): ListState<T> {
  if (outcome !== "passed") return { kind: "not_assessed", outcome };
  return items.length === 0 ? { kind: "none" } : { kind: "items", items: [...items] };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function sortLargeFiles(items: CodeQualityDto["metrics"]["largeFiles"]) {
  return [...items].sort((a, b) => b.lines - a.lines || cmp(a.file, b.file));
}

export function sortComplexFunctions(items: CodeQualityDto["metrics"]["complexFunctions"]) {
  return [...items].sort((a, b) => b.complexity - a.complexity || cmp(a.file, b.file) || cmp(a.name, b.name));
}

/** Longest cycles are not worse; show the shortest first because they are the easiest to untangle. */
export function sortCycles(items: readonly string[][]): string[][] {
  return [...items].sort((a, b) => a.length - b.length || cmp(a.join("\u0000"), b.join("\u0000")));
}

/** "a.ts -> b.ts -> a.ts": the chain closed back to its start. Plain text. */
export function describeCycle(cycle: readonly string[]): string {
  if (cycle.length === 0) return "";
  const first = cycle[0] as string;
  const closed = cycle[cycle.length - 1] === first ? cycle : [...cycle, first];
  return closed.join(" → ");
}

export const QUALITY_CHECK_IDS = { metrics: "quality_metrics", cycles: "quality_circular_deps" } as const;

export function listCountText(shown: number, total: number): string {
  return shown >= total ? `${total}` : `first ${shown} of ${total}`;
}
