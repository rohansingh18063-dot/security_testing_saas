import type { ReactNode } from "react";

/** "What is this page?" explainer box (plain-language first, Doc 09 principle 6). */
export function WhatIsThisPage({ children }: { children: ReactNode }) {
  return (
    <details className="rounded-xl border border-overview-blue-200 bg-overview-blue-50 p-4" open>
      <summary className="min-h-[44px] cursor-pointer text-sm font-semibold text-overview-blue-900">
        What is this page?
      </summary>
      <div className="mt-2 text-sm text-overview-blue-900">{children}</div>
    </details>
  );
}
