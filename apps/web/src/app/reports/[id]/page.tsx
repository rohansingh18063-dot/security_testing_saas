"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { PdfDownloadButton } from "@/components/advisory/PdfDownloadButton";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { Limitations, ModulesNotAssessed, ReportFindingsTable, ReportHeader, ReportScores } from "@/components/reports/ReportPreview";
import { openReportDownload, useReportPreview } from "@/lib/reports-api";

export default function ReportPreviewPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const preview = useReportPreview(id);
  const [busy, setBusy] = useState(false);
  const [dlError, setDlError] = useState<unknown>(null);

  async function download() {
    setBusy(true);
    setDlError(null);
    try {
      await openReportDownload(id);
    } catch (e) {
      setDlError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        module="reports"
        title="Report preview"
        trail={[{ label: "Reports", href: "/reports" }, { label: "Preview" }]}
      />
      <p className="text-sm text-slate-700">
        This is the content of the report as stored. A report cannot be generated without the sections
        Modules not assessed and Limitations and assumptions, so both are always shown below.
      </p>

      {!id ? (
        <p className="text-sm">This report link is not valid. <Link href="/reports" className="text-reports-sky-700 underline">Back to reports</Link></p>
      ) : preview.isPending ? (
        <div role="status" aria-label="Loading report" className="h-40 animate-pulse rounded-xl bg-reports-sky-50" />
      ) : preview.error ? (
        <ErrorNotice title="Could not load the report" error={preview.error} onRetry={() => void preview.refetch()} />
      ) : (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void download()}
              disabled={busy}
              className="min-h-[44px] rounded-lg bg-reports-sky-700 px-4 text-sm font-medium text-white hover:bg-reports-sky-900 focus:outline-none focus:ring-2 focus:ring-reports-sky-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Getting link..." : "Get download link"}
            </button>
            <PdfDownloadButton auditId={preview.data.audit.id} />
            <Link href="/reports" className="text-sm text-reports-sky-700 underline">Back to reports</Link>
          </div>
          {dlError ? <ErrorNotice title="Could not get a download link" error={dlError} /> : null}
          <ReportHeader manifest={preview.data} />
          <ReportScores manifest={preview.data} />
          <ModulesNotAssessed manifest={preview.data} />
          <Limitations manifest={preview.data} />
          <ReportFindingsTable findings={preview.data.findings} />
        </div>
      )}
    </div>
  );
}
