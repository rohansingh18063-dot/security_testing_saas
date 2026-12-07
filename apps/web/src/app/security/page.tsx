import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { DepsHubCard } from "@/components/security/deps/DepsHubCard";
import { ModuleHubCard } from "@/components/security/modules/ModuleHubCard";
import { SecretsHubCard } from "@/components/security/SecretsHubCard";
import { T2HubCards } from "@/components/security-t2/T2HubCards";
import { SecurityTabs } from "@/components/security/SecurityTabs";

export default function SecurityPage() {
  return (
    <div className="space-y-6">
      <PageHeader module="security" />
      <WhatIsThisPage>
        <p>
          The Security Center groups security results by area. Application code, Infrastructure, Secrets, Dependencies, API and Database are built so far, and Standards maps findings to OWASP lists. Each
          area will list which checks ran, which were not assessed, and the findings from the ones
          that ran. A check that did not run is never reported as passed.
        </p>
      </WhatIsThisPage>
      <SecurityTabs current="hub" />
      <ModuleHubCard kind="appsec" />
      <ModuleHubCard kind="infrastructure" />
      <DepsHubCard />
      <SecretsHubCard />
      <T2HubCards />
      <section aria-labelledby="hub-more-title" className="space-y-3 rounded-xl border border-security-rose-200 bg-white p-4">
        <h2 id="hub-more-title" className="font-heading text-lg font-semibold">
          API, Database and Standards
        </h2>
        <p className="text-sm text-slate-700">
          Each page shows which checks ran for a project and which were not assessed.
        </p>
        <ul className="flex flex-wrap gap-3">
          {[
            { href: "/security/api", label: "Open API inventory" },
            { href: "/security/database", label: "Open Database schema" },
            { href: "/security/standards", label: "Open Standards view" },
          ].map((l) => (
            <li key={l.href}>
              <Link
                href={l.href}
                className="inline-flex min-h-[44px] items-center rounded-lg bg-security-rose-700 px-4 text-sm font-medium text-white hover:bg-security-rose-900 focus:outline-none focus:ring-2 focus:ring-security-rose-700 focus:ring-offset-2"
              >
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
