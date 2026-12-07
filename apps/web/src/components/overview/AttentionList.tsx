import Link from "next/link";
import type { OverviewResponse } from "@audit/shared";

/** Only same-site paths are linked; anything else renders as plain text. */
export function isInternalPath(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//") && !href.includes("\\");
}

export function AttentionList({ items }: { items: OverviewResponse["attention"] }) {
  return (
    <section aria-labelledby="attention-title" className="space-y-2 rounded-xl border border-overview-blue-200 bg-white p-4">
      <h2 id="attention-title" className="font-heading text-lg font-semibold">
        What needs attention
      </h2>
      {items.length === 0 ? (
        <p className="text-sm text-slate-700">Nothing flagged from the audits run so far.</p>
      ) : (
        <ul className="divide-y divide-slate-200">
          {items.map((a, i) => (
            <li key={`${a.kind}-${i}`} className="py-2 text-sm">
              {isInternalPath(a.href) ? (
                <Link href={a.href} className="flex min-h-[44px] items-center font-medium text-overview-blue-700 underline">
                  {a.text}
                </Link>
              ) : (
                <span>{a.text}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
