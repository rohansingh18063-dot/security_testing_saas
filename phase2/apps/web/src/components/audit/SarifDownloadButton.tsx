"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api-client";

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

/**
 * Downloads the audit's findings as a SARIF file (a standard format that code-scanning tools can
 * import). The file never contains secret values or code snippets. The file name is fixed here,
 * never taken from the response. Uses the session cookie; GET needs no CSRF token.
 */
export function SarifDownloadButton({ auditId }: { auditId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${BASE_URL}/audits/${encodeURIComponent(auditId)}/sarif`, { credentials: "include" });
      if (!res.ok) {
        let code = "unknown_error";
        let message = res.statusText || "Download failed";
        try {
          const data = (await res.json()) as { error?: { code?: unknown; message?: unknown } };
          if (typeof data.error?.code === "string") code = data.error.code;
          if (typeof data.error?.message === "string") message = data.error.message;
        } catch {
          // Non-JSON error body: keep the defaults.
        }
        throw new ApiError(res.status, code, message, res.headers.get("x-request-id") ?? undefined);
      }
      const url = URL.createObjectURL(await res.blob());
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = `audit-${auditId}.sarif`;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (e) {
      setError(
        e instanceof ApiError
          ? `Could not download the file. ${e.message}${e.requestId ? ` (reference ${e.requestId})` : ""}`
          : "Could not download the file. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="inline-flex flex-col gap-1">
      <button
        type="button"
        onClick={download}
        disabled={busy}
        className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-2 disabled:opacity-50"
      >
        {busy ? "Preparing file..." : "Download findings (SARIF)"}
      </button>
      <span className="text-xs text-slate-600">
        A standard file format for code-scanning tools. It has no secret values and no code snippets.
      </span>
      {error ? (
        <span role="alert" className="text-xs text-red-800">
          {error}
        </span>
      ) : null}
    </div>
  );
}
