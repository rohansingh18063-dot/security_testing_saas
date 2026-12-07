"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api-client";
import { useCreateSuppression } from "@/lib/suppressions-api";
import { DialogShell, inputCls, primaryBtn, secondaryBtn } from "./DialogShell";
import { buildCreateBody, MAX_GLOB, MAX_REASON, MIN_REASON, validateExpiry, validatePathGlob, validateReason, validateRuleId, type SuppressionScope } from "./helpers";

/**
 * Create a suppression. Two shapes:
 *  - "rule_in_path": one rule in some files. An end date is REQUIRED because it also hides findings
 *    that do not exist yet.
 *  - "finding": one existing finding, identified by its fingerprint (passed in by the caller; the
 *    user never types it). End date optional.
 * A reason of at least 10 characters is always required and is stored with the suppression.
 */
export function SuppressionCreateDialog({
  projectId,
  scope,
  fingerprint,
  defaultRuleId = "",
  defaultPathGlob = "",
  onClose,
  onCreated,
}: {
  projectId: string;
  scope: SuppressionScope;
  fingerprint?: string | null;
  defaultRuleId?: string;
  defaultPathGlob?: string;
  onClose: () => void;
  onCreated?: () => void;
}) {
  const create = useCreateSuppression();
  const [ruleId, setRuleId] = useState(defaultRuleId);
  const [pathGlob, setPathGlob] = useState(defaultPathGlob);
  const [reason, setReason] = useState("");
  const [expiry, setExpiry] = useState("");
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const errs = {
    rule: scope === "rule_in_path" && touched ? validateRuleId(ruleId) : null,
    glob: scope === "rule_in_path" && touched ? validatePathGlob(pathGlob) : null,
    reason: touched ? validateReason(reason) : null,
    expiry: touched ? validateExpiry(scope, expiry) : null,
  };

  const submit = () => {
    setTouched(true);
    setServerError(null);
    const built = buildCreateBody({ projectId, scope, fingerprint, ruleId, pathGlob, reason, expiryDate: expiry });
    if (!built.ok) return;
    create.mutate(built.body, {
      onSuccess: () => {
        onCreated?.();
        onClose();
      },
      onError: (e) => setServerError(e instanceof ApiError ? e.message : "Could not save the suppression. Please try again."),
    });
  };

  const busy = create.isPending;
  const title = scope === "rule_in_path" ? "Hide one rule in some files" : "Hide this finding";
  const description =
    scope === "rule_in_path"
      ? "Matching findings found in future audits are marked as accepted risk, with your reason saved. This hides real results, so it always has an end date."
      : "This finding is marked as accepted risk in future audits, with your reason saved.";

  return (
    <DialogShell title={title} description={description} busy={busy} onClose={onClose}>
      {({ uid }) => (
        <>
          {scope === "rule_in_path" ? (
            <>
              <div className="space-y-1">
                <label htmlFor={`${uid}-rule`} className="text-sm font-medium">
                  Rule id
                </label>
                <input
                  id={`${uid}-rule`}
                  data-initial-focus
                  value={ruleId}
                  maxLength={200}
                  onChange={(e) => setRuleId(e.target.value)}
                  aria-invalid={errs.rule ? true : undefined}
                  className={inputCls}
                />
                {errs.rule ? <p className="text-sm text-security-rose-900">{errs.rule}</p> : null}
              </div>
              <div className="space-y-1">
                <label htmlFor={`${uid}-glob`} className="text-sm font-medium">
                  Files this applies to
                </label>
                <input
                  id={`${uid}-glob`}
                  value={pathGlob}
                  maxLength={MAX_GLOB}
                  onChange={(e) => setPathGlob(e.target.value)}
                  aria-invalid={errs.glob ? true : undefined}
                  aria-describedby={`${uid}-glob-help`}
                  className={inputCls}
                />
                <p id={`${uid}-glob-help`} className="text-xs text-slate-600">
                  A path from the project root. <code>*</code> matches anything inside one folder; <code>**</code> matches any number of folders. Example: <code>src/legacy/**</code> or <code>**/*.test.ts</code>. No other special characters, and no <code>..</code>.
                </p>
                {errs.glob ? <p className="text-sm text-security-rose-900">{errs.glob}</p> : null}
              </div>
            </>
          ) : null}

          <div className="space-y-1">
            <label htmlFor={`${uid}-reason`} className="text-sm font-medium">
              Reason (required, at least {MIN_REASON} characters)
            </label>
            <textarea
              id={`${uid}-reason`}
              {...(scope === "finding" ? { "data-initial-focus": true } : {})}
              value={reason}
              rows={4}
              maxLength={MAX_REASON}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={errs.reason ? true : undefined}
              className="w-full rounded-lg border border-slate-300 p-2 text-sm"
            />
            {errs.reason ? <p className="text-sm text-security-rose-900">{errs.reason}</p> : null}
          </div>

          <div className="space-y-1">
            <label htmlFor={`${uid}-expiry`} className="text-sm font-medium">
              {scope === "rule_in_path" ? "Ends on (required)" : "Ends on (optional)"}
            </label>
            <input id={`${uid}-expiry`} type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} className={inputCls} />
            <p className="text-xs text-slate-600">After this date the suppression stops applying and findings show up again at the next audit. It cannot be extended later; create a new one instead.</p>
            {errs.expiry ? <p className="text-sm text-security-rose-900">{errs.expiry}</p> : null}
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
            <button type="button" disabled={busy} onClick={submit} className={primaryBtn}>
              {busy ? "Saving..." : "Create suppression"}
            </button>
          </div>
        </>
      )}
    </DialogShell>
  );
}
