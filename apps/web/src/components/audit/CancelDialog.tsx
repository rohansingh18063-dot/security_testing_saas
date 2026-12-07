"use client";

import { useEffect, useRef } from "react";

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Modal confirm dialog: focus moves in, Tab is trapped, Esc closes, focus returns on close. */
export function CancelDialog({
  open,
  busy,
  onConfirm,
  onClose,
}: {
  open: boolean;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const returnTo = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement;
    // Start on the safe choice.
    ref.current?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      if (returnTo.current instanceof HTMLElement) returnTo.current.focus();
    };
  }, [open]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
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
        aria-labelledby="cancel-dialog-title"
        aria-describedby="cancel-dialog-desc"
        className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl"
      >
        <h2 id="cancel-dialog-title" className="font-heading text-lg font-semibold">
          Cancel this audit?
        </h2>
        <p id="cancel-dialog-desc" className="text-sm text-slate-700">
          Modules that have not finished will be marked Cancelled and will not be checked. You can start
          a new audit at any time.
        </p>
        <div className="flex flex-wrap justify-end gap-3">
          <button
            type="button"
            data-initial-focus
            onClick={onClose}
            className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium hover:bg-slate-50"
          >
            Keep running
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="min-h-[44px] rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 disabled:opacity-60"
          >
            {busy ? "Cancelling..." : "Cancel audit"}
          </button>
        </div>
      </div>
    </div>
  );
}
