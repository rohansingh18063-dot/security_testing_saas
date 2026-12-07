"use client";

import { useEffect, useState } from "react";
import {
  EMPTY_FILTERS,
  FINDING_MODULE_IDS,
  hasActiveFilters,
  MAX_SEARCH_LENGTH,
  OWASP_STANDARDS,
  SEVERITIES,
  STATUSES,
  type FindingFilters,
} from "./filters";
import { statusLabel } from "./detail";
import { moduleName } from "./labels";
import { SAVED_VIEWS_KEY, MAX_VIEW_NAME, parseSavedViews, removeView, serializeSavedViews, upsertView, type SavedView } from "./saved-views";

const selectCls = "min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm";
const btnCls =
  "min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-findings-orange-700";

function readViews(): SavedView[] {
  try {
    return parseSavedViews(window.localStorage.getItem(SAVED_VIEWS_KEY));
  } catch {
    return []; // storage blocked: the page still works, views just are not remembered
  }
}

function writeViews(views: SavedView[]): boolean {
  try {
    window.localStorage.setItem(SAVED_VIEWS_KEY, serializeSavedViews(views));
    return true;
  } catch {
    return false;
  }
}

/** Filter row + saved views. The search box is applied after a short pause so each keystroke is not a request. */
export function FindingsFilterBar({
  filters,
  onChange,
  projects,
}: {
  filters: FindingFilters;
  onChange: (next: FindingFilters) => void;
  projects: readonly { id: string; name: string }[];
}) {
  const [text, setText] = useState(filters.q);
  const [views, setViews] = useState<SavedView[]>([]);
  const [viewName, setViewName] = useState("");
  const [storageNote, setStorageNote] = useState<string | null>(null);

  useEffect(() => setViews(readViews()), []);
  // Keep the box in step when a saved view or "Clear filters" changes the value from outside.
  useEffect(() => setText(filters.q), [filters.q]);
  useEffect(() => {
    if (text === filters.q) return;
    const t = setTimeout(() => onChange({ ...filters, q: text }), 300);
    return () => clearTimeout(t);
  }, [text, filters, onChange]);

  const set = (key: keyof FindingFilters) => (e: React.ChangeEvent<HTMLSelectElement>) => onChange({ ...filters, [key]: e.target.value });

  const saveView = () => {
    const next = upsertView(views, viewName, filters);
    if (next.length === 0) return;
    setViews(next);
    setStorageNote(writeViews(next) ? null : "This browser blocked saving, so the view will be forgotten when you close the page.");
    setViewName("");
  };
  const deleteView = (name: string) => {
    const next = removeView(views, name);
    setViews(next);
    writeViews(next);
  };

  return (
    <section aria-label="Filters" className="space-y-3 rounded-xl border border-findings-orange-200 bg-findings-orange-50 p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="space-y-1 text-sm font-medium">
          Search
          <input
            type="search"
            value={text}
            maxLength={MAX_SEARCH_LENGTH}
            onChange={(e) => setText(e.target.value)}
            placeholder="Title, rule or file"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal"
          />
        </label>
        <label className="space-y-1 text-sm font-medium">
          Project
          <select value={filters.projectId} onChange={set("projectId")} className={selectCls}>
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm font-medium">
          Module
          <select value={filters.moduleId} onChange={set("moduleId")} className={selectCls}>
            <option value="">All modules</option>
            {FINDING_MODULE_IDS.map((id) => (
              <option key={id} value={id}>
                {moduleName(id)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm font-medium">
          Severity
          <select value={filters.severity} onChange={set("severity")} className={selectCls}>
            <option value="">Any severity</option>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s[0]!.toUpperCase() + s.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm font-medium">
          Status
          <select value={filters.status} onChange={set("status")} className={selectCls}>
            <option value="">Any status</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm font-medium">
          Standard (OWASP Top 10)
          <select value={filters.standard} onChange={set("standard")} className={selectCls}>
            <option value="">Any standard</option>
            {OWASP_STANDARDS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        {hasActiveFilters(filters) ? (
          <button type="button" className={btnCls} onClick={() => onChange(EMPTY_FILTERS)}>
            Clear filters
          </button>
        ) : null}
        <label className="space-y-1 text-sm font-medium">
          Save these filters as a view
          <span className="flex gap-2">
            <input
              type="text"
              value={viewName}
              maxLength={MAX_VIEW_NAME}
              onChange={(e) => setViewName(e.target.value)}
              placeholder="View name"
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal"
            />
            <button type="button" className={btnCls} disabled={viewName.trim() === ""} onClick={saveView}>
              Save view
            </button>
          </span>
        </label>
      </div>
      {storageNote ? <p role="status" className="text-sm text-slate-700">{storageNote}</p> : null}

      {views.length > 0 ? (
        <div>
          <p className="text-sm font-medium">Saved views</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {views.map((v) => (
              <li key={v.name} className="flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white">
                <button
                  type="button"
                  onClick={() => onChange(v.filters)}
                  className="min-h-[44px] px-3 text-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-findings-orange-700"
                >
                  {v.name}
                </button>
                <button
                  type="button"
                  aria-label={`Delete saved view ${v.name}`}
                  onClick={() => deleteView(v.name)}
                  className="min-h-[44px] border-l border-slate-200 px-3 text-sm text-slate-600 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-findings-orange-700"
                >
                  <span aria-hidden="true">{"✕"}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
