import type { OverviewResponse } from "@audit/shared";

/** The four number tiles from Doc 09 section 4.1. Zeros are shown as zeros. */
export function OverviewTiles({ tiles }: { tiles: OverviewResponse["tiles"] }) {
  const items: { label: string; value: number; note: string }[] = [
    { label: "Projects", value: tiles.projects, note: "in this organisation" },
    { label: "Open critical", value: tiles.openCritical, note: "findings still open" },
    { label: "Open high", value: tiles.openHigh, note: "findings still open" },
    { label: "Resolved, last 30 days", value: tiles.verifiedResolved30d, note: "confirmed by a later audit" },
    { label: "Audits running", value: tiles.auditsRunning, note: "right now" },
  ];
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      {items.map((t) => (
        <div key={t.label} className="rounded-xl border border-overview-blue-200 bg-overview-blue-50 p-4">
          <dt className="text-xs font-medium text-overview-blue-900">{t.label}</dt>
          <dd className="mt-1 text-3xl font-semibold text-overview-blue-900">{t.value}</dd>
          <dd className="text-xs text-slate-700">{t.note}</dd>
        </div>
      ))}
    </dl>
  );
}
