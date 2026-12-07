import type { ReactElement } from "react";

/** The five outcome states from Doc 09 section 1. Passed is not "not assessed". */
export type Outcome = "passed" | "failed" | "not_assessed" | "not_applicable" | "error";

interface OutcomeDef {
  label: string;
  /** Border style differs per state so colour is never the only signal. */
  box: string;
  icon: ReactElement;
}

const svg = (children: ReactElement) => (
  <svg
    viewBox="0 0 24 24"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const OUTCOMES: Record<Outcome, OutcomeDef> = {
  passed: {
    label: "Passed",
    box: "border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900",
    icon: svg(<path d="M5 12.5l4.5 4.5L19 7" />),
  },
  failed: {
    label: "Failed",
    box: "border-security-rose-200 bg-security-rose-50 text-security-rose-900",
    icon: svg(<path d="M6 6l12 12M18 6L6 18" />),
  },
  not_assessed: {
    label: "Not assessed",
    box: "border-dashed border-slate-400 bg-white text-slate-800",
    icon: svg(
      <>
        <circle cx="12" cy="12" r="9" strokeDasharray="3 3" />
        <path d="M9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1-1.5 2M12 17h.01" />
      </>,
    ),
  },
  not_applicable: {
    label: "Not applicable",
    box: "border-slate-200 bg-slate-50 text-slate-700",
    icon: svg(<path d="M6 12h12" />),
  },
  error: {
    label: "Error",
    box: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900",
    icon: svg(<path d="M12 3l10 18H2L12 3zM12 10v5M12 18h.01" />),
  },
};

export function OutcomeBadge({ outcome, reason }: { outcome: Outcome; reason?: string }) {
  const def = OUTCOMES[outcome];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${def.box}`}
      // Reason code (e.g. no_live_target) shown as tooltip per Doc 09 section 5.
      title={reason}
      data-outcome={outcome}
    >
      {def.icon}
      <span>{def.label}</span>
    </span>
  );
}
