import type { AuditStatus } from "@audit/shared";

// Icon + text + border style per status, so colour is never the only signal.
const DEFS: Record<AuditStatus, { label: string; box: string; icon: string }> = {
  created: { label: "Created", box: "border-slate-200 bg-slate-50 text-slate-700", icon: "•" },
  queued: { label: "Queued", box: "border-audits-violet-200 bg-audits-violet-50 text-audits-violet-900", icon: "⏳" },
  running: { label: "Running", box: "border-audits-violet-700 bg-audits-violet-100 text-audits-violet-900", icon: "▶" },
  completed: { label: "Completed", box: "border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900", icon: "✓" },
  completed_partial: {
    label: "Partial assessment",
    box: "border-dashed border-slate-500 bg-white text-slate-900",
    icon: "◐",
  },
  failed: { label: "Failed", box: "border-security-rose-200 bg-security-rose-50 text-security-rose-900", icon: "✕" },
  cancelled: { label: "Cancelled", box: "border-slate-300 bg-slate-100 text-slate-800", icon: "⊘" },
};

export function auditStatusLabel(status: AuditStatus): string {
  return DEFS[status].label;
}

export function AuditStatusChip({ status }: { status: AuditStatus }) {
  const d = DEFS[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${d.box}`}
      data-status={status}
    >
      <span aria-hidden="true">{d.icon}</span>
      <span>{d.label}</span>
    </span>
  );
}
