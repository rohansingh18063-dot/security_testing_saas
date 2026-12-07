"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal shell shared by the suppression dialogs: focus moves to the first [data-initial-focus]
 * element, Tab is trapped, Esc closes (unless busy) and focus returns to the opener.
 * Same behaviour as the findings ActionDialog.
 */
export function DialogShell({
  title,
  description,
  busy,
  onClose,
  children,
}: {
  title: string;
  description: string;
  busy: boolean;
  onClose: () => void;
  children: (ids: { uid: string }) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const uid = useId();

  useEffect(() => {
    const opener = document.activeElement;
    ref.current?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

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
    // Focus trap lives on the backdrop wrapper; the dialog itself carries role="dialog".
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4" onKeyDown={onKeyDown}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        aria-describedby={`${uid}-desc`}
        className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl"
      >
        <h2 id={`${uid}-title`} className="font-heading text-lg font-semibold">
          {title}
        </h2>
        <p id={`${uid}-desc`} className="text-sm text-slate-700">
          {description}
        </p>
        {children({ uid })}
      </div>
    </div>
  );
}

export const secondaryBtn = "min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-findings-orange-700";
export const primaryBtn =
  "min-h-[44px] rounded-lg bg-findings-orange-700 px-4 text-sm font-medium text-white hover:bg-findings-orange-900 focus:outline-none focus:ring-2 focus:ring-findings-orange-700 focus:ring-offset-2 disabled:opacity-60";
export const inputCls = "min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm";
