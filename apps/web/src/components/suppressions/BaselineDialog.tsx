"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api-client";
import { useCreateBaseline } from "@/lib/suppressions-api";
import { DialogShell, primaryBtn, secondaryBtn } from "./DialogShell";
import { baselineResultText, buildBaselineBody, limitList, MAX_REASON, MIN_REASON, validateReason } from "./helpers";

export interface BaselineFinding {
  id: string;
  title: string;
  severity: string;
  filePath: string | null;
  line: number | null;
}

const LIST_LIMIT = 50;

/**
 * "Accept all current findings as the starting point" for ONE audit. Every open finding of the
 * audit becomes accepted risk with one shared reason, which is saved on each finding. The list
 * below is what the user is agreeing to; the caller passes ALL open findings of that audit
 * (the API applies to every open finding of the audit, so a partial list would mislead).
 * This is a bulk risk acceptance, so it is never offered without the reason and the list.
 */
export function BaselineDialog({
  auditId,
  findings,
  onClose,
}: {
  auditId: string;
  findings: readonly BaselineFinding[];
  onClose: () => void;
}) {
  const baseline = useCreateBaseline();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [result, setResult] = useState<number | null>(null);

  const reasonErr = touched ? validateReason(reason) : null;
  const { shown, hidden } = limitList(findings.map((f) => f.id), LIST_LIMIT);
  const shownSet = new Set(shown);
  const rows = findings.filter((f) => shownSet.has(f.id));
  const busy = baseline.isPending;

  const submit = () => {
    setTouched(true);
    setServerError(null);
    const built = buildBaselineBody(auditId, reason);
    if (!built.ok) return;
    baseline.mutate(built.body, {
      onSuccess: (r) => setResult(r.applied),
      onError: (e) => setServerError(e instanceof ApiError ? e.message : "Could not apply the baseline. Please try again."),
    });
  };

  return (
    <DialogShell
      title="Accept the current findings as a starting point"
      description="Every open finding of this audit is marked as accepted risk with the same reason. Nothing is fixed and nothing is hidden: the findings stay on record, and new findings in later audits are still reported."
      busy={busy}
      onClose={onClose}
    >
      {({ uid }) =>
        result !== null ? (
          <>
            <p role="status" className="text-sm">
              {baselineResultText(result)}
            </p>
            <div className="flex justify-end">
              <button type="button" data-initial-focus onClick={onClose} className={primaryBtn}>
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <section aria-label="Findings this applies to" className="space-y-2">
              <p className="text-sm font-medium">{findings.length === 0 ? "There are no open findings in this audit." : `${findings.length} open ${findings.length === 1 ? "finding" : "findings"} will be changed:`}</p>
              {rows.length > 0 ? (
                <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2 text-sm">
                  {rows.map((f) => (
                    <li key={f.id} className="break-words">
                      <span className="font-medium">{f.severity}</span>: {f.title}
                      {f.filePath ? <span className="text-slate-600"> ({f.line ? `${f.filePath}:${f.line}` : f.filePath})</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {hidden > 0 ? <p className="text-xs text-slate-600">and {hidden} more not shown here.</p> : null}
            </section>

            <div className="space-y-1">
              <label htmlFor={`${uid}-reason`} className="text-sm font-medium">
                Reason for all of them (required, at least {MIN_REASON} characters)
              </label>
              <textarea
                id={`${uid}-reason`}
                data-initial-focus
                value={reason}
                rows={4}
                maxLength={MAX_REASON}
                onChange={(e) => setReason(e.target.value)}
                aria-invalid={reasonErr ? true : undefined}
                className="w-full rounded-lg border border-slate-300 p-2 text-sm"
              />
              {reasonErr ? <p className="text-sm text-security-rose-900">{reasonErr}</p> : null}
            </div>

            {serverError ? (
              <p role="alert" className="text-sm text-security-rose-900">
                {serverError}
              </p>
            ) : null}

            <div className="flex flex-wrap justify-end gap-3">
              <button type="button" disabled={busy} onClick={onClose} className={secondaryBtn}>
                Cancel
              </button>
              <button type="button" disabled={busy || findings.length === 0} onClick={submit} className={primaryBtn}>
                {busy ? "Applying..." : "Accept all as risk"}
              </button>
            </div>
          </>
        )
      }
    </DialogShell>
  );
}
