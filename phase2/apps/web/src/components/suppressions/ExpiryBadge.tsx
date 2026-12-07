import { expiryBadge, type ExpiryBadge as Badge } from "./helpers";

// Icon + text + border style per tone, so colour is never the only signal.
const TONE: Record<Badge["tone"], { cls: string; icon: string }> = {
  expired: { cls: "border-dashed border-slate-400 bg-white text-slate-800", icon: "M6 6l12 12M18 6L6 18" },
  soon: { cls: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900", icon: "M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z" },
  active: { cls: "border-findings-orange-200 bg-findings-orange-50 text-findings-orange-900", icon: "M5 12.5l4.5 4.5L19 7" },
  none: { cls: "border-findings-orange-200 bg-findings-orange-50 text-findings-orange-900", icon: "M12 8v5M12 16.5h.01M12 3a9 9 0 100 18 9 9 0 000-18z" },
};

/** Expiry state of a suppression: "Expired on ...", "Ends in N days", "Ends on ...", "No end date". */
export function ExpiryBadge({ status, expiresAt }: { status: "active" | "expired"; expiresAt: string | null }) {
  const b = expiryBadge({ status, expiresAt });
  const t = TONE[b.tone];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${t.cls}`}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={t.icon} />
      </svg>
      {b.label}
    </span>
  );
}
