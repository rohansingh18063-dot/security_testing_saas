import { authShortLabel, authText, isStateChanging, normaliseMethod } from "./format";

/** HTTP method chip. The word is always shown, so colour is never the only signal. */
export function MethodChip({ method }: { method: string }) {
  const m = normaliseMethod(method);
  const box = isStateChanging(m)
    ? "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900"
    : m === "GET"
      ? "border-overview-blue-200 bg-overview-blue-50 text-overview-blue-900"
      : "border-slate-300 bg-slate-50 text-slate-800";
  return (
    <span className={`inline-flex min-w-[4.5rem] justify-center rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${box}`}>
      {m}
    </span>
  );
}

/**
 * Auth heuristic chip. "No auth detected" is a prompt to look, not a verdict; the
 * full heuristic sentence is in the tooltip and in the table's explanation.
 * Middleware detected is never styled as a pass (neutral colours, dashed for unknown).
 */
export function AuthChip({ auth }: { auth: string }) {
  const box =
    auth === "none_detected"
      ? "border-security-rose-200 bg-security-rose-50 text-security-rose-900"
      : auth === "middleware_detected"
        ? "border-slate-300 bg-slate-50 text-slate-800"
        : "border-dashed border-slate-400 bg-white text-slate-800";
  return (
    <span title={authText(auth)} className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${box}`}>
      {authShortLabel(auth)}
    </span>
  );
}
