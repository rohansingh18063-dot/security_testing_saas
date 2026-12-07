import Link from "next/link";
import { WIZARD_STEPS } from "./wizard-state";

/**
 * Five-step progress indicator. Done steps show a tick and link back; the current step is
 * filled violet and marked aria-current="step"; later steps are plain text (not links).
 * `completed` is how many steps the user has finished.
 */
export function Stepper({ current, completed }: { current: number; completed: number }) {
  return (
    <nav aria-label="New audit steps">
      <ol className="flex flex-wrap gap-2">
        {WIZARD_STEPS.map((step, i) => {
          const isCurrent = i === current;
          const isDone = i < completed && !isCurrent;
          const base = "flex min-h-[44px] items-center gap-2 rounded-lg border px-3 text-sm font-medium";
          const body = (
            <>
              <span
                aria-hidden="true"
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  isCurrent
                    ? "bg-white text-audits-violet-700"
                    : isDone
                      ? "bg-audits-violet-700 text-white"
                      : "border border-slate-400 text-slate-700"
                }`}
              >
                {isDone ? (
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12.5l4.5 4.5L19 7" />
                  </svg>
                ) : (
                  i + 1
                )}
              </span>
              <span>{step.label}</span>
              {isDone ? <span className="sr-only"> (done)</span> : null}
            </>
          );
          return (
            <li key={step.key}>
              {isCurrent ? (
                <span aria-current="step" className={`${base} border-audits-violet-700 bg-audits-violet-700 text-white`}>
                  {body}
                </span>
              ) : isDone ? (
                <Link
                  href={step.href}
                  className={`${base} border-audits-violet-200 bg-audits-violet-50 text-audits-violet-900 hover:bg-audits-violet-100`}
                >
                  {body}
                </Link>
              ) : (
                <span className={`${base} border-slate-300 bg-white text-slate-700`}>{body}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
