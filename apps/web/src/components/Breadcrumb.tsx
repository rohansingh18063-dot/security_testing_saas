import Link from "next/link";

export interface Crumb {
  label: string;
  /** Omit for the current page (rendered as plain text with aria-current). */
  href?: string;
}

/** Breadcrumb trail. "Overview" is always the first crumb; pass the rest. */
export function Breadcrumb({ items }: { items: readonly Crumb[] }) {
  const trail: Crumb[] = [{ label: "Overview", href: "/" }, ...items];
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-slate-600">
        {trail.map((crumb, i) => {
          const last = i === trail.length - 1;
          return (
            <li key={`${i}-${crumb.label}`} className="flex items-center gap-1">
              {i > 0 ? <span aria-hidden="true">/</span> : null}
              {crumb.href && !last ? (
                <Link
                  href={crumb.href}
                  className="rounded underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className={last ? "font-medium text-slate-900" : undefined}>
                  {crumb.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
