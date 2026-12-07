import Link from "next/link";

const CARDS: { href: string; title: string; text: string }[] = [
  { href: "/findings", title: "Findings", text: "Every finding across projects, with status and evidence." },
  { href: "/security", title: "Security Center", text: "Secrets, dependencies and other security modules." },
  { href: "/coverage", title: "Coverage", text: "What was and was not assessed, and why." },
  { href: "/risk-trends", title: "Risk and trends", text: "Severity by confidence, and open findings over time." },
  { href: "/history", title: "Audit history", text: "Past audits and what changed between them." },
  { href: "/reports", title: "Reports", text: "Export an audit with its limitations stated." },
];

export function GoDeeper() {
  return (
    <section aria-labelledby="deeper-title" className="space-y-3">
      <h2 id="deeper-title" className="font-heading text-lg font-semibold">
        Go deeper
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {CARDS.map((c) => (
          <li key={c.href}>
            <Link
              href={c.href}
              className="block h-full min-h-[44px] rounded-xl border border-overview-blue-200 bg-overview-blue-50 p-4 hover:bg-overview-blue-100"
            >
              <span className="font-semibold text-overview-blue-900">{c.title}</span>
              <span className="mt-1 block text-sm text-slate-800">{c.text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
