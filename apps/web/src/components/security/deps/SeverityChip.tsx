import type { ReactElement } from "react";

const icon = (children: ReactElement) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

// Icon shape + text + border style differ per level so colour is never the only signal.
export const SEVERITY_DEF: Record<string, { label: string; box: string; icon: ReactElement }> = {
  critical: { label: "Critical", box: "border-security-rose-700 bg-security-rose-100 text-security-rose-900", icon: icon(<path d="M12 3l10 18H2L12 3zM12 10v5M12 18h.01" />) },
  high: { label: "High", box: "border-security-rose-200 bg-security-rose-50 text-security-rose-900", icon: icon(<path d="M12 5v14M6 11l6-6 6 6" />) },
  medium: { label: "Medium", box: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900", icon: icon(<path d="M5 12h14" />) },
  low: { label: "Low", box: "border-slate-300 bg-slate-50 text-slate-800", icon: icon(<path d="M12 5v14M6 13l6 6 6-6" />) },
  info: { label: "Info", box: "border-dashed border-overview-blue-200 bg-overview-blue-50 text-overview-blue-900", icon: icon(<><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>) },
};

/** Severity chip: icon + text. Unknown values render as "Unknown", never as low. */
export function SeverityChip({ severity }: { severity: string }) {
  const known = SEVERITY_DEF[severity];
  const def = known ?? SEVERITY_DEF.info!;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${def.box}`}>
      {def.icon}
      <span>{known ? def.label : "Unknown"}</span>
    </span>
  );
}
