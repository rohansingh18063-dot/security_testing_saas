import { safeEvidence } from "./outcome-from-check";

/**
 * Evidence cell for a secret. Renders ONLY a value that passes isMaskedSnippet
 * (optional public key prefix + fixed mask); anything else renders the fixed mask.
 * Plain text only, never HTML, and the input is never echoed in any other attribute.
 */
export function MaskedValue({ value }: { value: unknown }) {
  return (
    <code
      role="img"
      aria-label="Value hidden for safety"
      title="Value hidden for safety"
      className="inline-block rounded-md border border-security-rose-200 bg-security-rose-50 px-2 py-0.5 font-mono text-xs text-security-rose-900"
    >
      {safeEvidence(value)}
    </code>
  );
}
