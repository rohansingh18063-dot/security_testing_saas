"use client";

import { useState } from "react";

interface ClipboardLike {
  writeText?: (text: string) => Promise<void>;
}
interface FallbackDoc {
  createElement: (tag: "textarea") => {
    value: string;
    select: () => void;
    setAttribute: (k: string, v: string) => void;
    className: string;
  };
  body: { appendChild: (n: never) => unknown; removeChild: (n: never) => unknown };
  execCommand: (cmd: string) => boolean;
}

/**
 * Copies text with navigator.clipboard, falling back to a hidden textarea + execCommand("copy").
 * Returns true when one of the two worked. Nothing leaves the browser.
 */
export async function copyText(
  text: string,
  clipboard: ClipboardLike | undefined = typeof navigator === "undefined" ? undefined : navigator.clipboard,
  doc: FallbackDoc | undefined = typeof document === "undefined" ? undefined : (document as unknown as FallbackDoc),
): Promise<boolean> {
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // fall through to the textarea fallback
    }
  }
  if (!doc) return false;
  const ta = doc.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.className = "fixed left-0 top-0 h-px w-px opacity-0";
  doc.body.appendChild(ta as never);
  try {
    ta.select();
    return doc.execCommand("copy");
  } catch {
    return false;
  } finally {
    doc.body.removeChild(ta as never);
  }
}

const btn =
  "min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-findings-orange-700 focus:ring-offset-2";

/** The prompt text is built by the caller from data already on the page. */
export function FixPromptButton({ prompt, label = "Copy fix prompt" }: { prompt: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    setState((await copyText(prompt)) ? "copied" : "failed");
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void copy()} className={btn}>
          {label}
        </button>
        <span role="status" aria-live="polite" className="text-sm text-slate-700">
          {state === "copied" ? "Copied" : state === "failed" ? "Could not copy. Open Show prompt and copy it by hand." : ""}
        </span>
      </div>
      <p className="text-xs text-slate-600">Review before pasting into an AI tool: it contains code from your project.</p>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">Show prompt</summary>
        <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900">{prompt}</pre>
      </details>
    </div>
  );
}
