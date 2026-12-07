"use client";

import { useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { formatDateTime } from "@/components/projects/format";
import { downloadAuditLogCsv, useAuditLog, type AuditLogFilters } from "@/lib/settings-api";
import { inputCls, secondaryBtn, Skeleton } from "./SettingsFrame";

const PAGE_SIZE = 25;

/** date input (YYYY-MM-DD) -> ISO bounds; empty -> undefined. */
function dayStart(d: string): string | undefined {
  return d ? `${d}T00:00:00.000Z` : undefined;
}
function dayEnd(d: string): string | undefined {
  return d ? `${d}T23:59:59.999Z` : undefined;
}

export function AuditLogPanel() {
  const [action, setAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offset, setOffset] = useState(0);
  const [exportError, setExportError] = useState<unknown>(null);
  const [exporting, setExporting] = useState(false);

  const filters: AuditLogFilters = { action: action.trim() || undefined, from: dayStart(from), to: dayEnd(to) };
  const log = useAuditLog({ ...filters, limit: PAGE_SIZE, offset });
  const total = log.data?.total ?? 0;
  const entries = log.data?.entries ?? [];
  const first = total === 0 ? 0 : offset + 1;
  const last = Math.min(offset + PAGE_SIZE, total);

  async function onExport() {
    setExporting(true);
    setExportError(null);
    try {
      await downloadAuditLogCsv(filters);
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(false);
    }
  }

  const field = (id: string, label: string, el: React.ReactNode) => (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {el}
    </div>
  );

  return (
    <div className="space-y-4">
      <form
        className="flex flex-wrap items-end gap-3"
        aria-label="Filter the audit log"
        onSubmit={(e) => e.preventDefault()}
      >
        {field(
          "log-action",
          "Action",
          <input
            id="log-action"
            value={action}
            placeholder="for example policy.updated"
            onChange={(e) => {
              setAction(e.target.value);
              setOffset(0);
            }}
            className={`${inputCls} w-64`}
          />,
        )}
        {field(
          "log-from",
          "From",
          <input
            id="log-from"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setOffset(0);
            }}
            className={inputCls}
          />,
        )}
        {field(
          "log-to",
          "To",
          <input
            id="log-to"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setOffset(0);
            }}
            className={inputCls}
          />,
        )}
        <button type="button" onClick={() => void onExport()} disabled={exporting} className={secondaryBtn}>
          {exporting ? "Exporting..." : "Export CSV"}
        </button>
      </form>
      <p className="text-xs text-slate-600">Dates are in UTC. The export uses the same filters.</p>

      {exportError ? <ErrorNotice title="Could not export the audit log" error={exportError} /> : null}

      {log.isPending ? (
        <Skeleton label="Loading audit log" />
      ) : log.error ? (
        <ErrorNotice title="Could not load the audit log" error={log.error} onRetry={() => void log.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState
          title={total === 0 && (action || from || to) ? "No entries match these filters" : "No audit log entries yet"}
          description="Important actions, such as changing the policy or requesting source deletion, are recorded here."
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Audit log entries, newest first</caption>
              <thead className="bg-settings-cyan-50 text-settings-cyan-900">
                <tr>
                  <th scope="col" className="px-3 py-2">When</th>
                  <th scope="col" className="px-3 py-2">Action</th>
                  <th scope="col" className="px-3 py-2">Summary</th>
                  <th scope="col" className="px-3 py-2">By</th>
                  <th scope="col" className="px-3 py-2">Target</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="border-t border-slate-200 align-top">
                    <td className="whitespace-nowrap px-3 py-2">{formatDateTime(e.at)}</td>
                    <td className="px-3 py-2">
                      <code className="text-xs">{e.action}</code>
                    </td>
                    <td className="px-3 py-2">{e.summary}</td>
                    <td className="px-3 py-2 text-xs">{e.actorUserId ? <code>{e.actorUserId.slice(0, 8)}</code> : "System"}</td>
                    <td className="px-3 py-2 text-xs">
                      {e.targetType ? `${e.targetType}${e.targetId ? ` ${e.targetId.slice(0, 8)}` : ""}` : "None"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <nav aria-label="Audit log pages" className="flex items-center justify-between gap-3">
            <p className="text-sm text-slate-700" aria-live="polite">
              Showing {first} to {last} of {total}
            </p>
            <div className="flex gap-2">
              <button type="button" className={secondaryBtn} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                Previous
              </button>
              <button type="button" className={secondaryBtn} disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
                Next
              </button>
            </div>
          </nav>
        </>
      )}
    </div>
  );
}
