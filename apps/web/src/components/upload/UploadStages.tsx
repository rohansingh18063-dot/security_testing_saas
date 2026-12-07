/** Stages shown to the user: Uploaded -> Checking archive -> Scanning for malware -> Accepted. */
export const UPLOAD_STAGES = ["Uploaded", "Checking archive", "Scanning for malware", "Accepted"] as const;

/**
 * Stepper. `current` is the index of the active stage (0-based); stages before
 * it are done. `current` = 4 means all complete. State is conveyed by text and
 * icon ("done", "in progress", "waiting"), not colour alone.
 */
export function UploadStages({ current, failed }: { current: number; failed?: boolean }) {
  return (
    <ol className="flex flex-col gap-2 sm:flex-row sm:gap-4" aria-label="Upload progress">
      {UPLOAD_STAGES.map((label, i) => {
        const done = i < current;
        const active = i === current && !failed;
        const state = failed && i === current ? "stopped" : done ? "done" : active ? "in progress" : "waiting";
        return (
          <li
            key={label}
            aria-current={active ? "step" : undefined}
            className={`flex min-h-[44px] flex-1 items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
              done
                ? "border-projects-teal-200 bg-projects-teal-100 text-projects-teal-900"
                : active
                  ? "border-2 border-projects-teal-700 bg-projects-teal-50 font-medium text-projects-teal-900"
                  : failed && i === current
                    ? "border-dashed border-security-rose-700 bg-security-rose-50 text-security-rose-900"
                    : "border-dashed border-slate-300 bg-white text-slate-600"
            }`}
          >
            <span aria-hidden="true" className="inline-flex h-5 w-5 items-center justify-center text-xs font-bold">
              {done ? "✓" : failed && i === current ? "✕" : active ? "●" : i + 1}
            </span>
            <span>
              {label}
              <span className="sr-only"> ({state})</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
