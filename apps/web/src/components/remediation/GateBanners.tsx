import Link from "next/link";
import { gateNotices } from "../../lib/remediation/guards";
import type { RemediationStatusDto, SandboxGateStatusDto } from "../../lib/remediation/types";

/**
 * One banner per closed gate, each with an honest explanation of what is off and why. Rendered as text only.
 * An undefined `status` or `sandbox` means "could not be loaded", which shows a notice instead of assuming anything
 * is on. Callers should not render this while the requests are still loading.
 */
export function GateBanners({
  status,
  sandbox,
  showSettingsLink = true,
}: {
  status: RemediationStatusDto | undefined;
  sandbox: SandboxGateStatusDto | undefined;
  showSettingsLink?: boolean;
}) {
  const notices = gateNotices(status, sandbox);
  if (notices.length === 0) return null;
  return (
    <section aria-label="Why some actions are switched off" className="space-y-2" data-testid="gate-banners">
      {notices.map((n) => (
        <div key={n.id} data-gate={n.id} className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-4 text-performance-amber-900">
          <p className="text-sm font-semibold">{n.title}</p>
          <p className="mt-1 text-sm">{n.body}</p>
        </div>
      ))}
      {sandbox && !sandbox.allowed ? (
        <p className="text-xs text-slate-700" data-testid="gate-server-reason">
          Server says: {sandbox.reason || "the gate is closed."} {sandbox.notice}
        </p>
      ) : null}
      {showSettingsLink ? (
        <p className="text-sm">
          <Link href="/remediation/settings" className="text-fixes-emerald-700 underline">
            Open Fix settings
          </Link>
        </p>
      ) : null}
    </section>
  );
}
