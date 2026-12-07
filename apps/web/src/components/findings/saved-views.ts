// Saved filter views, kept in this browser only (localStorage). Pure parsing/updating helpers;
// the storage calls themselves are wrapped in try/catch by the component because storage can be
// blocked or throw (private windows, cleared site data).

import { sanitizeFilters, type FindingFilters } from "./filters";

export const SAVED_VIEWS_KEY = "audit.findings.savedViews.v1";
export const MAX_SAVED_VIEWS = 20;
export const MAX_VIEW_NAME = 40;

export interface SavedView {
  name: string;
  filters: FindingFilters;
}

function cleanName(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_VIEW_NAME) : "";
}

/** Never throws: bad JSON, wrong shapes, duplicate or empty names are dropped. */
export function parseSavedViews(raw: string | null | undefined): SavedView[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: SavedView[] = [];
  for (const item of data) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const name = cleanName(rec.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, filters: sanitizeFilters(rec.filters) });
    if (out.length >= MAX_SAVED_VIEWS) break;
  }
  return out;
}

export function serializeSavedViews(views: readonly SavedView[]): string {
  return JSON.stringify(views.slice(0, MAX_SAVED_VIEWS).map((v) => ({ name: v.name, filters: sanitizeFilters(v.filters) })));
}

/** Adds a view, or replaces the one with the same name. Returns the list unchanged if the name is empty. */
export function upsertView(views: readonly SavedView[], name: string, filters: FindingFilters): SavedView[] {
  const clean = cleanName(name);
  if (!clean) return [...views];
  const next = views.filter((v) => v.name !== clean);
  next.push({ name: clean, filters: sanitizeFilters(filters) });
  // Oldest views fall off first when the cap is reached.
  return next.slice(-MAX_SAVED_VIEWS);
}

export function removeView(views: readonly SavedView[], name: string): SavedView[] {
  return views.filter((v) => v.name !== name);
}
