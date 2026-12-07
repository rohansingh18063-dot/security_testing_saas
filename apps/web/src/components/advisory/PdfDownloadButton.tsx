"use client";

import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { downloadAuditPdf } from "@/lib/advisory/advisory-api";

/**
 * "Download PDF" for one audit (the PDF API is keyed by audit id, not by report id). On click it finds the stored
 * PDF for that audit or asks the API to create it, then downloads it through a short-lived link. A refusal shows the
 * API's error message instead of failing silently.
 */
export function PdfDownloadButton({ auditId, label = "Download PDF" }: { auditId: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function onClick() {
    setBusy(true);
    setError(null);
    try {
      await downloadAuditPdf(auditId);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void onClick()}
        disabled={busy}
        className="min-h-[44px] rounded-lg border border-reports-sky-700 bg-reports-sky-50 px-4 text-sm font-medium text-reports-sky-900 hover:bg-reports-sky-100 focus:outline-none focus:ring-2 focus:ring-reports-sky-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? "Preparing PDF..." : label}
      </button>
      {error ? <ErrorNotice title="Could not download the PDF" error={error} /> : null}
    </div>
  );
}
