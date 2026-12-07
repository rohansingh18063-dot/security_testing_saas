"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ACTION_LABEL, actionNeedsJustification, expiryToIso, MAX_JUSTIFICATION, MIN_JUSTIFICATION, validateJustification, type FindingActionKey } from "./detail";

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const COPY: Record<FindingActionKey, string> = {
  acknowledge: "Acknowledging tells your team you have seen this finding. It stays open until an audit no longer finds it.",
  accept_risk:
    "You are choosing to live with this risk for now. The reason is saved in the finding's history. If you set a date, the finding should be looked at again then.",
  false_positive: "You are saying this is not a real problem. The reason is saved in the finding's history so others can check it.",
  reopen: "The finding goes back to Reopened so it shows up in the open list again.",
};

/**
 * Confirm dialog for a finding action. Accept risk and false positive require a written reason
 * (min 10 characters); accept risk also takes an optional expiry date. Focus is trapped, Esc closes.
 */
export function ActionDialog({
  action,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  action: FindingActionKey | null;
  busy: boolean;
  error: string | null;
  onSubmit: (input: { justification?: string; expiresAt?: string }) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const returnTo = useRef<Element | null>(null);
  const uid = useId();
  const [reason, setReason] = useState("");
  const [expiry, setExpiry] = useState("");
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!action) return;
    setReason("");
    setExpiry("");
    setTouched(false);
    returnTo.current = document.activeElement;
    ref.current?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      if (returnTo.current instanceof HTMLElement) returnTo.current.focus();
    };
  }, [action]);

  if (!action) return null;
  const needsReason = actionNeedsJustification(action);
  const reasonError = needsReason && touched ? validateJustification(reason) : null;
  const expiryIso = expiryToIso(expiry);
  const expiryError = action === "accept_risk" && expiry !== "" && expiryIso === null ? "Pick a date in the future, or leave it empty." : null;

  const submit = () => {
    setTouched(true);
    if (needsReason && validateJustification(reason) !== null) return;
    if (expiryError) return;
    onSubmit({
      justification: needsReason ? reason.trim() : undefined,
      expiresAt: action === "accept_risk" && expiryIso ? expiryIso : undefined,
    });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      if (!busy) onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const items = ref.current ? Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)) : [];
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    // Focus trap (Tab/Escape) lives on the backdrop wrapper; the dialog itself carries role="dialog".
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onKeyDown={onKeyDown}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        aria-describedby={`${uid}-desc`}
        className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl"
      >
        <h2 id={`${uid}-title`} className="font-heading text-lg font-semibold">
          {ACTION_LABEL[action]}
        </h2>
        <p id={`${uid}-desc`} className="text-sm text-slate-700">
          {COPY[action]}
        </p>

        {needsReason ? (
          <div className="space-y-1">
            <label htmlFor={`${uid}-reason`} className="text-sm font-medium">
              Reason (required, at least {MIN_JUSTIFICATION} characters)
            </label>
            <textarea
              id={`${uid}-reason`}
              data-initial-focus
              value={reason}
              maxLength={MAX_JUSTIFICATION}
              rows={4}
              onChange={(e) => setReason(e.target.value)}
              onBlur={() => setTouched(true)}
              aria-invalid={reasonError ? true : undefined}
              aria-describedby={reasonError ? `${uid}-reason-err` : undefined}
              className="w-full rounded-lg border border-slate-300 p-2 text-sm"
            />
            {reasonError ? (
              <p id={`${uid}-reason-err`} className="text-sm text-security-rose-900">
                {reasonError}
              </p>
            ) : null}
          </div>
        ) : null}

        {action === "accept_risk" ? (
          <div className="space-y-1">
            <label htmlFor={`${uid}-expiry`} className="text-sm font-medium">
              Review again on (optional)
            </label>
            <input
              id={`${uid}-expiry`}
              type="date"
              value={expiry}
              onChange={(e) => setExpiry(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            {expiryError ? <p className="text-sm text-security-rose-900">{expiryError}</p> : null}
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="text-sm text-security-rose-900">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-3">
          <button
            type="button"
            {...(needsReason ? {} : { "data-initial-focus": true })}
            disabled={busy}
            onClick={onClose}
            className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={submit}
            className="min-h-[44px] rounded-lg bg-findings-orange-700 px-4 text-sm font-medium text-white hover:bg-findings-orange-900 disabled:opacity-60"
          >
            {busy ? "Saving..." : ACTION_LABEL[action]}
          </button>
        </div>
      </div>
    </div>
  );
}
