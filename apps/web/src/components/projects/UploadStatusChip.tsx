import type { UploadStatus } from "@audit/shared";
import type { ReactElement } from "react";

interface Def {
  label: string;
  box: string;
  icon: ReactElement;
}

const svg = (children: ReactElement) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

// Icon + text + border style, so colour is never the only signal (Doc 09).
const clock = svg(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </>,
);

const DEFS: Record<UploadStatus, Def> = {
  uploading: { label: "Uploading", box: "border-slate-300 bg-slate-50 text-slate-800", icon: clock },
  uploaded: { label: "Waiting for checks", box: "border-slate-300 bg-slate-50 text-slate-800", icon: clock },
  validating: { label: "Checking", box: "border-projects-teal-200 bg-projects-teal-50 text-projects-teal-900", icon: clock },
  accepted: {
    label: "Accepted",
    box: "border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900",
    icon: svg(<path d="M5 12.5l4.5 4.5L19 7" />),
  },
  rejected: {
    label: "Rejected",
    box: "border-security-rose-200 bg-security-rose-50 text-security-rose-900",
    icon: svg(<path d="M6 6l12 12M18 6L6 18" />),
  },
  error: {
    label: "Error",
    box: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900",
    icon: svg(<path d="M12 3l10 18H2L12 3zM12 10v5M12 18h.01" />),
  },
};

export function UploadStatusChip({ status }: { status: UploadStatus }) {
  const def = DEFS[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium ${def.box}`}
      data-status={status}
    >
      {def.icon}
      <span>{def.label}</span>
    </span>
  );
}
