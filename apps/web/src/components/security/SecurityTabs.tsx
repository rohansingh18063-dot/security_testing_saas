import Link from "next/link";

/** The 7 domains of Doc 09 section 4.4, each tied to the module that will feed it. */
const DOMAINS = [
  { label: "Application code", moduleId: "01", href: "/security/appsec" },
  { label: "Login and permissions", moduleId: "02", href: "/security/auth" },
  { label: "API", moduleId: "03", href: "/security/api" },
  { label: "Database", moduleId: "04", href: "/security/database" },
  { label: "Dependencies", moduleId: "05", href: "/security/dependencies" },
  { label: "Secrets", moduleId: "06", href: "/security/secrets" },
  { label: "Infrastructure", moduleId: "13", href: "/security/infrastructure" },
  { label: "Standards", moduleId: "standards", href: "/security/standards" },
  { label: "Errors and logging", moduleId: "11", href: "/security/errors" },
  { label: "Reliability", moduleId: "19", href: "/security/reliability" },
  { label: "AI/LLM", moduleId: "20", href: "/security/ai-security" },
  { label: "Tests", moduleId: "12", href: "/security/tests" },
] as const;

/** Tab strip. Every domain listed here has a built page. */
export function SecurityTabs({ current }: { current?: "hub" | "secrets" | "dependencies" | "appsec" | "infrastructure" | "api" | "database" | "standards" | "auth" | "errors" | "reliability" | "ai-security" | "tests" }) {
  return (
    <nav aria-label="Security domains">
      <ul className="flex flex-wrap gap-2">
        {DOMAINS.map((d) => {
          const base = "flex min-h-[44px] items-center gap-2 rounded-lg border px-3 text-sm";
          {
            const active = d.href === `/security/${current}`;
            return (
              <li key={d.label}>
                <Link
                  href={d.href}
                  aria-current={active ? "page" : undefined}
                  className={`${base} font-medium focus:outline-none focus:ring-2 focus:ring-security-rose-700 ${
                    active
                      ? "border-security-rose-700 bg-security-rose-100 text-security-rose-900"
                      : "border-security-rose-200 bg-white text-security-rose-900 hover:bg-security-rose-50"
                  }`}
                >
                  {d.label}
                </Link>
              </li>
            );
          }
        })}
      </ul>
    </nav>
  );
}
