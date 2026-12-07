import Link from "next/link";

export type ProjectTabKey = "summary" | "tech" | "audits" | "findings" | "settings";

/** Tab strip shared by the project pages. Every tab is a real link; no tab is a placeholder. */
export default function ProjectTabs({ projectId, active }: { projectId: string; active: ProjectTabKey }) {
  const pid = encodeURIComponent(projectId);
  const tabs: { key: ProjectTabKey; label: string; href: string }[] = [
    { key: "summary", label: "Summary", href: `/projects/${pid}` },
    { key: "tech", label: "Tech inventory", href: `/projects/${pid}/tech` },
    { key: "audits", label: "Audits", href: `/history?projectId=${pid}` },
    { key: "findings", label: "Findings", href: `/findings?projectId=${pid}` },
    { key: "settings", label: "Settings", href: "/settings" },
  ];
  return (
    <nav aria-label="Project sections" className="overflow-x-auto border-b border-projects-teal-200">
      <ul className="flex min-w-max gap-1">
        {tabs.map((t) => {
          const isActive = t.key === active;
          return (
            <li key={t.key}>
              <Link
                href={t.href}
                aria-current={isActive ? "page" : undefined}
                className={`inline-flex min-h-[44px] items-center border-b-2 px-3 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-projects-teal-700 ${
                  isActive
                    ? "border-projects-teal-700 text-projects-teal-900"
                    : "border-transparent text-slate-700 hover:border-projects-teal-200 hover:text-projects-teal-900"
                }`}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
