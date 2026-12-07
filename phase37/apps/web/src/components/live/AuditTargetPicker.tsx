"use client";

import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useSetAuditLiveTarget } from "@/lib/live/api";
import { targetCanBeScanned } from "@/lib/live/gates";
import type { LiveTargetDto } from "@/lib/live/types";

function origin(t: LiveTargetDto): string {
  return `${t.scheme}://${t.host}${t.port === 443 || t.port === 80 ? "" : `:${t.port}`}`;
}

/**
 * Records which live site an audit is tested against (PUT live-results/audits/:auditId/target). It starts nothing: whether
 * a run happens is decided later by the safety checks. Only verified sites can be picked. The server keeps the FIRST choice
 * for an audit, so the copy says that plainly instead of implying it can be changed.
 */
export function AuditTargetPicker({ auditId, targets }: { auditId: string; targets: readonly LiveTargetDto[] }) {
  const [targetId, setTargetId] = useState("");
  const save = useSetAuditLiveTarget();
  const verified = targets.filter(targetCanBeScanned);

  return (
    <section aria-labelledby="audit-target-title" className="space-y-2" data-testid="audit-target-picker">
      <h3 id="audit-target-title" className="font-semibold">
        Live site for this audit
      </h3>
      <p className="text-sm text-slate-700">
        Choose which verified site this audit may be measured against. This does not start a scan. The first site chosen for an audit stays: to test a
        different site, run a new audit. Owners and admins only.
      </p>
      {verified.length === 0 ? (
        <p className="text-sm text-slate-700" data-testid="audit-target-none">
          No verified site yet, so there is nothing to choose. Add and verify a site on the live targets page.
        </p>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (targetId) save.mutate({ auditId, body: { targetId } });
          }}
        >
          <div>
            <label htmlFor="audit-target" className="text-sm font-medium">
              Verified site
            </label>
            <select
              id="audit-target"
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="mt-1 block min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <option value="">Choose a site</option>
              {verified.map((t) => (
                <option key={t.id} value={t.id}>
                  {origin(t)}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={!targetId || save.isPending}
            className="min-h-[44px] rounded-lg border border-performance-amber-700 px-4 text-sm font-medium hover:bg-performance-amber-50 focus:outline-none focus:ring-2 focus:ring-performance-amber-700 disabled:opacity-50"
          >
            Use this site for the audit
          </button>
        </form>
      )}
      {save.isSuccess ? (
        <p role="status" className="text-sm" data-testid="audit-target-saved">
          Saved. If a site was already chosen for this audit, that earlier choice stays.
        </p>
      ) : null}
      {save.error ? <ErrorNotice title="Could not save the choice" error={save.error} /> : null}
    </section>
  );
}
