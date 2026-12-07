import type { ReactNode } from "react";

/** The "What is this page?" box every page starts with (Doc 09). Light pastel, plain words. */
export function WhatIsThis({ children }: { children: ReactNode }) {
  return (
    <aside
      aria-label="What is this page?"
      className="mb-5 rounded-lg border border-overview-blue-200 bg-overview-blue-50 px-3 py-2 text-sm text-overview-blue-900"
    >
      <p className="font-medium">What is this page?</p>
      <p className="mt-1">{children}</p>
    </aside>
  );
}

export function Notice({ tone, children }: { tone: "error" | "ok" | "info"; children: ReactNode }) {
  const cls =
    tone === "error"
      ? "border-security-rose-200 bg-security-rose-50 text-security-rose-900"
      : tone === "ok"
        ? "border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900"
        : "border-overview-blue-200 bg-overview-blue-50 text-overview-blue-900";
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${cls}`}>
      {children}
    </div>
  );
}
