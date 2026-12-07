"use client";

import type { DependenciesProjectDto } from "@audit/shared";
import { useState } from "react";
import { ErrorNotice } from "../../projects/ErrorNotice";
import { formatBytes, formatShortHash } from "../../projects/format";
import { downloadSbom } from "@/lib/security-api";

/** SBOM download through the authenticated API; disabled with a reason when there is none. */
export function SbomDownload({ auditId, sbom }: { auditId: string; sbom: DependenciesProjectDto["sbom"] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function onClick() {
    setBusy(true);
    setError(null);
    try {
      await downloadSbom(auditId);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const available = sbom.available;
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-700">
        An SBOM (software bill of materials) is a machine-readable list of every package in your project.
      </p>
      <button
        type="button"
        onClick={() => void onClick()}
        disabled={!available || busy}
        aria-describedby="sbom-note"
        className="min-h-[44px] rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-700"
      >
        {busy ? "Downloading..." : "Download SBOM (CycloneDX JSON)"}
      </button>
      <p id="sbom-note" className="text-xs text-slate-600">
        {available
          ? `${sbom.sizeBytes !== null ? formatBytes(sbom.sizeBytes) : "Size unknown"}${
              sbom.sha256 ? `, SHA-256 ${formatShortHash(sbom.sha256)}` : ""
            }`
          : "No SBOM is available for this audit. It is created when the dependency scan finishes; it can be missing if the scan did not produce one."}
      </p>
      {error ? <ErrorNotice title="Could not download the SBOM" error={error} /> : null}
    </div>
  );
}
