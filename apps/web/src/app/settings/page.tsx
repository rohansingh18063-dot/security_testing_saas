import Link from "next/link";
import { SettingsFrame } from "@/components/settings/SettingsFrame";

const CARDS = [
  { href: "/settings/members", title: "Members", text: "See who belongs to your organisation and what each role can do." },
  { href: "/settings/policy", title: "AI and data policy", text: "Choose what may be sent to an AI provider and set a monthly budget." },
  { href: "/settings/retention", title: "Retention", text: "Decide how long source files and reports are kept, or delete source now." },
  { href: "/settings/audit-log", title: "Audit log", text: "Review who changed what, and export the record as a CSV file." },
  { href: "/settings/support-access", title: "Support access", text: "Grant staff time-limited access and review the access log." },
  { href: "/settings/security", title: "Account security", text: "Protect your own sign-in with a second step (MFA)." },
] as const;

export default function SettingsPage() {
  return (
    <SettingsFrame
      active="home"
      intro={
        <p>
          Settings cover your organisation and its members, how your data is handled, the audit log and your account
          security. Settings that change how your data is handled explain their effect before you save them.
        </p>
      }
    >
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {CARDS.map((c) => (
          <li key={c.href}>
            <Link
              href={c.href}
              className="block h-full rounded-xl border border-settings-cyan-200 bg-settings-cyan-50 p-4 hover:bg-settings-cyan-100 focus:outline-none focus:ring-2 focus:ring-settings-cyan-700"
            >
              <h2 className="font-heading text-lg font-semibold text-settings-cyan-900">{c.title}</h2>
              <p className="mt-1 text-sm text-settings-cyan-900">{c.text}</p>
            </Link>
          </li>
        ))}
      </ul>
    </SettingsFrame>
  );
}
