import Link from "next/link";

export const SETTINGS_NAV_ITEMS = [
  { id: "home", label: "Home", href: "/settings" },
  { id: "members", label: "Members", href: "/settings/members" },
  { id: "policy", label: "AI and data policy", href: "/settings/policy" },
  { id: "retention", label: "Retention", href: "/settings/retention" },
  { id: "audit-log", label: "Audit log", href: "/settings/audit-log" },
  { id: "security", label: "Account security", href: "/settings/security" },
] as const;

/** Section tabs for Settings. `active` is an item id (home, members, policy, retention, audit-log, security). */
export default function SettingsNav({ active }: { active: string }) {
  return (
    <nav aria-label="Settings sections" className="flex flex-wrap gap-2">
      {SETTINGS_NAV_ITEMS.map((item) => {
        const isActive = item.id === active;
        return (
          <Link
            key={item.id}
            href={item.href}
            aria-current={isActive ? "page" : undefined}
            className={`inline-flex min-h-[44px] items-center rounded-lg border px-4 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-settings-cyan-700 ${
              isActive
                ? "border-settings-cyan-200 bg-settings-cyan-100 text-settings-cyan-900"
                : "border-slate-200 bg-white text-slate-700 hover:bg-settings-cyan-50"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
