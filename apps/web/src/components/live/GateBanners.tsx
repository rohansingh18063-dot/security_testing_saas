import Link from "next/link";
import { gateNotices } from "@/lib/live/gates";
import type { LiveSettingsDto, LiveTargetDto } from "@/lib/live/types";

/**
 * One banner per closed live-scan gate, text only. `settings` undefined means unknown, which shows the
 * "could not be loaded" notice instead of assuming anything is on.
 */
export function GateBanners({
  settings,
  targets,
  linkToTargets = false,
}: {
  settings: LiveSettingsDto | undefined;
  targets?: readonly LiveTargetDto[];
  linkToTargets?: boolean;
}) {
  const notices = gateNotices(settings, targets);
  if (notices.length === 0) return null;
  return (
    <section aria-label="Why live scanning is not running" className="space-y-2" data-testid="live-gate-banners">
      {notices.map((n) => (
        <div key={n.id} data-gate={n.id} className="rounded-xl border border-performance-amber-200 bg-performance-amber-50 p-4 text-performance-amber-900">
          <p className="text-sm font-semibold">{n.title}</p>
          <p className="mt-1 text-sm">{n.body}</p>
        </div>
      ))}
      {linkToTargets ? (
        <p className="text-sm">
          <Link href="/live-targets" className="text-performance-amber-700 underline">
            Open live targets
          </Link>
        </p>
      ) : null}
    </section>
  );
}
