import type { ReactNode } from "react";

/** Real empty state: explains what produces data; never fake data (Doc 09 section 5). */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <section
      aria-labelledby="empty-state-title"
      className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-slate-300 px-6 py-12 text-center"
    >
      <h2 id="empty-state-title" className="text-lg font-semibold">
        {title}
      </h2>
      {description ? <p className="max-w-md text-sm text-slate-600">{description}</p> : null}
      {action}
    </section>
  );
}
