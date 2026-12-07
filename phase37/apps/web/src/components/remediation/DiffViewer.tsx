"use client";

import { useMemo, useState } from "react";
import { parseUnifiedDiff, toSplitRows, wasAltered, type DiffLine } from "../../lib/remediation/diff";
import type { FileDiff } from "../../lib/remediation/diff-split";

// Text-only diff viewer. Every string is a React text child (escaped). There is no dangerouslySetInnerHTML, no
// markdown, no links: file paths and code come from customer repositories and AI output and are treated as hostile.

const ROW: Record<DiffLine["kind"], string> = {
  add: "bg-fixes-emerald-50 text-fixes-emerald-900",
  del: "bg-security-rose-50 text-security-rose-900",
  ctx: "bg-white text-slate-800",
  hunk: "bg-overview-blue-50 text-overview-blue-900",
  meta: "bg-slate-50 text-slate-600",
};
// Marker characters so colour is never the only signal.
const MARK: Record<DiffLine["kind"], string> = { add: "+", del: "-", ctx: " ", hunk: "@", meta: "#" };

function Cell({ line }: { line: DiffLine | null }) {
  if (!line) return <td className="bg-slate-50" colSpan={2} />;
  return (
    <>
      <td className={`select-none px-2 text-right text-xs text-slate-500 ${ROW[line.kind]}`}>{line.kind === "del" ? line.oldNo : line.newNo ?? line.oldNo}</td>
      <td className={`whitespace-pre-wrap break-all px-2 ${ROW[line.kind]}`}>
        <span aria-hidden="true">{MARK[line.kind]} </span>
        {line.text}
      </td>
    </>
  );
}

export function DiffViewer({ file, defaultView = "unified" }: { file: FileDiff; defaultView?: "unified" | "split" }) {
  const [view, setView] = useState<"unified" | "split">(defaultView);
  const parsed = useMemo(() => parseUnifiedDiff(file.diff), [file.diff]);
  const rows = useMemo(() => (view === "split" ? toSplitRows(parsed.lines) : []), [view, parsed.lines]);
  const alteredCount = useMemo(() => file.diff.split("\n").filter(wasAltered).length, [file.diff]);

  return (
    <section aria-label={`Changes to ${file.path}`} className="overflow-hidden rounded-xl border border-slate-200">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fixes-emerald-50 px-3 py-2">
        <h3 className="break-all font-mono text-sm font-semibold text-fixes-emerald-900">{file.path}</h3>
        <div className="flex items-center gap-3 text-xs">
          <span className="text-fixes-emerald-900">+{file.additions}</span>
          <span className="text-security-rose-900">-{file.deletions}</span>
          <div role="group" aria-label="Diff layout" className="flex overflow-hidden rounded-lg border border-slate-300 bg-white">
            {(["unified", "split"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`min-h-[44px] px-3 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-fixes-emerald-700 ${view === v ? "bg-fixes-emerald-100 text-fixes-emerald-900" : "text-slate-700"}`}
              >
                {v === "unified" ? "Unified" : "Side by side"}
              </button>
            ))}
          </div>
        </div>
      </header>
      {alteredCount > 0 ? (
        <p className="border-b border-slate-200 bg-performance-amber-50 px-3 py-2 text-xs text-performance-amber-900">
          {alteredCount} line(s) were changed for display: hidden characters were replaced with a marker, long lines shortened, or lines that look like secrets hidden.
        </p>
      ) : null}
      {parsed.lines.length === 0 ? (
        <p className="px-3 py-4 text-sm text-slate-700">This file has no textual changes to show (for example a rename or a binary file).</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-xs" data-testid="diff-table">
            <tbody>
              {view === "unified"
                ? parsed.lines.map((l, i) => (
                    <tr key={i} data-kind={l.kind}>
                      <td className={`select-none px-2 text-right text-slate-500 ${ROW[l.kind]}`}>{l.kind === "del" ? l.oldNo : l.newNo ?? l.oldNo}</td>
                      <td className={`whitespace-pre-wrap break-all px-2 ${ROW[l.kind]}`}>
                        <span aria-hidden="true">{MARK[l.kind]} </span>
                        {l.text}
                      </td>
                    </tr>
                  ))
                : rows.map((r, i) =>
                    r.span ? (
                      <tr key={i} data-kind={r.span.kind}>
                        <td colSpan={4} className={`px-2 ${ROW[r.span.kind]}`}>{r.span.text}</td>
                      </tr>
                    ) : (
                      <tr key={i}>
                        <Cell line={r.left} />
                        <Cell line={r.right} />
                      </tr>
                    ),
                  )}
            </tbody>
          </table>
        </div>
      )}
      {parsed.truncated ? (
        <p className="border-t border-slate-200 bg-performance-amber-50 px-3 py-2 text-xs text-performance-amber-900">
          The diff is long, so only the first lines are shown. Download the patch bundle to read all of it.
        </p>
      ) : null}
    </section>
  );
}
