"use client";

import { openReportDownload, useReports } from "@/lib/reports-api";
import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "../EmptyState";
import { PdfDownloadButton } from "../advisory/PdfDownloadButton";
import { ErrorNotice } from "../projects/ErrorNotice";
import { formatBytes, formatDateTime, formatShortHash } from "../projects/format";
import { expiryState, expiryText, formatLabel } from "./format";

/** Reports list with a "Get download link" action (link endpoint, then navigate to the signed URL). */
export function ReportsList() {
  const reports = useReports();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ id: string; error: unknown } | null>(null);

  async function download(id: string) {
    setBusyId(id);
    setFailure(null);
    try {
      await openReportDownload(id);
    } catch (error) {
      setFailure({ id, error });
    } finally {
      setBusyId(null);
    }
  }

  if (reports.isPending) {
    return <div role="status" aria-label="Loading reports" className="h-32 animate-pulse rounded-xl bg-reports-sky-50" />;
  }
  if (reports.error) {
    return <ErrorNotice title="Could not load reports" error={reports.error} onRetry={() => void reports.refetch()} />;
  }
  const rows = reports.data.reports;
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No reports yet"
        description="Generate a report from a finished audit above. Reports are kept for a limited time."
      />
    );
  }

  return (
    <div className="space-y-3">
      {failure ? <ErrorNotice title="Could not get a download link" error={failure.error} /> : null}
      <div className="overflow-x-auto rounded-xl border border-reports-sky-200">
        <table className="w-full min-w-[820px] text-left text-sm">
          <caption className="sr-only">Generated reports</caption>
          <thead className="bg-reports-sky-50 text-reports-sky-900">
            <tr>
              <th scope="col" className="px-4 py-3 font-semibold">Project and audit</th>
              <th scope="col" className="px-4 py-3 font-semibold">Format</th>
              <th scope="col" className="px-4 py-3 font-semibold">Size</th>
              <th scope="col" className="px-4 py-3 font-semibold">Manifest hash</th>
              <th scope="col" className="px-4 py-3 font-semibold">Created</th>
              <th scope="col" className="px-4 py-3 font-semibold">Expiry</th>
              <th scope="col" className="px-4 py-3 font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.map((r) => {
              const expiry = expiryState(r.expiresAt);
              const expired = expiry.kind === "expired";
              return (
                <tr key={r.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium">{r.projectName}</p>
                    <Link href={`/audits/${r.auditId}`} className="text-xs text-reports-sky-700 underline">View audit</Link>
                  </td>
                  <td className="px-4 py-3">{formatLabel(r.format)}</td>
                  <td className="px-4 py-3">{formatBytes(r.sizeBytes)}</td>
                  <td className="px-4 py-3 font-mono text-xs" title={r.manifestHash}>{formatShortHash(r.manifestHash)}</td>
                  <td className="px-4 py-3">{formatDateTime(r.createdAt)}</td>
                  <td className="px-4 py-3">
                    <span title={formatDateTime(r.expiresAt)}>{expiryText(expiry)}</span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <Link
                        href={`/reports/${r.id}`}
                        className="inline-flex min-h-[44px] items-center rounded-lg border border-reports-sky-700 px-3 text-sm font-medium text-reports-sky-700 hover:bg-reports-sky-50"
                      >
                        Preview
                      </Link>
                      <button
                        type="button"
                        onClick={() => void download(r.id)}
                        disabled={expired || busyId === r.id}
                        className="min-h-[44px] rounded-lg bg-reports-sky-700 px-3 text-sm font-medium text-white hover:bg-reports-sky-900 focus:outline-none focus:ring-2 focus:ring-reports-sky-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {busyId === r.id ? "Getting link..." : "Get download link"}
                      </button>
                      <PdfDownloadButton auditId={r.auditId} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
