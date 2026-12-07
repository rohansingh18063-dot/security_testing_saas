"use client";

import { useState } from "react";

/** Copies `value` to the clipboard; announces the result politely. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed"); // clipboard can be blocked (insecure context, permissions)
    }
    setTimeout(() => setState("idle"), 2000);
  }
  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={label}
        className="min-h-[44px] rounded-lg border border-projects-teal-200 px-3 text-sm font-medium text-projects-teal-700 hover:bg-projects-teal-50 focus:outline-none focus:ring-2 focus:ring-projects-teal-700"
      >
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy"}
      </button>
      <span className="sr-only" role="status">
        {state === "copied" ? "Copied to clipboard" : ""}
      </span>
    </>
  );
}
