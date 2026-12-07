"use client";

const btn =
  "min-h-[44px] rounded-lg px-4 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-findings-orange-700 focus:ring-offset-2 disabled:opacity-50";

/**
 * Bulk actions are limited to Acknowledge and Export (Doc 09 4.7). Accepting risk or marking false
 * positives is never bulk here: it needs a written reason per finding.
 */
export function BulkBar({
  selectedCount,
  ackableCount,
  busy,
  exporting,
  onAcknowledge,
  onExport,
  onClear,
}: {
  selectedCount: number;
  /** How many of the selected findings can be acknowledged (open or reopened). */
  ackableCount: number;
  busy: boolean;
  exporting: boolean;
  onAcknowledge: () => void;
  onExport: () => void;
  onClear: () => void;
}) {
  return (
    <div role="region" aria-label="Bulk actions" className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
      <p className="text-sm" aria-live="polite">
        {selectedCount === 0 ? "Select findings to acknowledge them." : `${selectedCount} selected, ${ackableCount} can be acknowledged.`}
      </p>
      <button
        type="button"
        disabled={busy || ackableCount === 0}
        onClick={onAcknowledge}
        className={`${btn} bg-findings-orange-700 text-white hover:bg-findings-orange-900`}
      >
        {busy ? "Acknowledging..." : "Acknowledge selected"}
      </button>
      <button type="button" disabled={exporting} onClick={onExport} className={`${btn} border border-slate-300 bg-white hover:bg-slate-50`}>
        {exporting ? "Preparing CSV..." : "Export filtered list (CSV)"}
      </button>
      {selectedCount > 0 ? (
        <button type="button" onClick={onClear} className={`${btn} border border-slate-300 bg-white hover:bg-slate-50`}>
          Clear selection
        </button>
      ) : null}
    </div>
  );
}
