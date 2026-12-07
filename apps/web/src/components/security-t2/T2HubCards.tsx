import Link from "next/link";

const CARDS = [
  { href: "/security/auth", title: "Login and permissions (02)" },
  { href: "/security/errors", title: "Errors and logging (11)" },
  { href: "/security/reliability", title: "Reliability (19)" },
  { href: "/security/ai-security", title: "AI and LLM security (20)" },
  { href: "/security/tests", title: "Tests (12)" },
] as const;

/** Hub entries for the T2 module pages. Results live on each page; a check that did not run reads "Not assessed", never a pass. */
export function T2HubCards() {
  return (
    <section aria-labelledby="hub-t2-title" className="space-y-3 rounded-xl border border-security-rose-200 bg-white p-4">
      <h2 id="hub-t2-title" className="font-heading text-lg font-semibold">
        More security areas
      </h2>
      <p className="text-sm text-slate-700">Status: Not assessed until an audit has run for a project. Open a page to see which checks ran.</p>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {CARDS.map((c) => (
          <li key={c.href}>
            <Link
              href={c.href}
              className="block h-full rounded-lg border border-security-rose-200 bg-security-rose-50 p-3 text-sm font-medium text-security-rose-900 hover:bg-security-rose-100 focus:outline-none focus:ring-2 focus:ring-security-rose-700"
            >
              {c.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
