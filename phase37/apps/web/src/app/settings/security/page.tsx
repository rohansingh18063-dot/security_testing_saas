import type { Metadata } from "next";
import { MfaSettingsPanel } from "@/components/auth/mfa/MfaSettingsPanel";
import { EnterpriseNav } from "@/components/enterprise/ui";
import { OrgMfaPolicy } from "@/components/enterprise/OrgMfaPolicy";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
// Owned by workstream F (default export, prop `active`).
import SettingsNav from "@/components/settings/SettingsNav";

export const metadata: Metadata = { title: "Sign-in security | Audit Platform" };

/**
 * Supersedes the live /settings/security page: it keeps everything that page showed (your own two-factor panel and the
 * sessions note) and adds the organisation two-factor rule. Merge this file over the live one, do not keep both.
 */
export default function SignInSecurityPage() {
  return (
    <div className="space-y-6">
      <PageHeader module="settings" />
      <WhatIsThisPage>
        <p>Two parts. The first is your own two-factor sign-in, which every member can turn on. The second is the organisation rule: owners and people with the right permission can require two-factor for everyone.</p>
        <p className="mt-1">Single sign-on is set up on its own page.</p>
      </WhatIsThisPage>
      <SettingsNav active="security" />
      <EnterpriseNav current="/settings/security" />
      <MfaSettingsPanel />
      <OrgMfaPolicy />
      <section className="rounded-xl border border-settings-cyan-200 bg-white p-4 sm:p-6">
        <h2 className="text-lg font-semibold text-slate-900">Active sessions</h2>
        <p className="mt-1 text-sm text-slate-700">Coming later. For now, sessions end after a period of inactivity.</p>
      </section>
    </div>
  );
}
