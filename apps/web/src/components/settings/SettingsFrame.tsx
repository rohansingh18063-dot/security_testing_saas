import type { ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import SettingsNav from "./SettingsNav";

/** Common top of every settings page: header, plain-language intro, section tabs. */
export function SettingsFrame({
  active,
  title,
  intro,
  children,
}: {
  active: string;
  title?: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-6">
      <PageHeader
        module="settings"
        title={title}
        trail={title ? [{ label: "Settings", href: "/settings" }, { label: title }] : undefined}
      />
      <WhatIsThisPage>{intro}</WhatIsThisPage>
      <SettingsNav active={active} />
      {children}
    </div>
  );
}

export const primaryBtn =
  "inline-flex min-h-[44px] items-center justify-center rounded-lg bg-settings-cyan-700 px-4 text-sm font-medium text-white hover:bg-settings-cyan-900 focus:outline-none focus:ring-2 focus:ring-settings-cyan-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryBtn =
  "inline-flex min-h-[44px] items-center justify-center rounded-lg border border-settings-cyan-700 px-4 text-sm font-medium text-settings-cyan-900 hover:bg-settings-cyan-50 focus:outline-none focus:ring-2 focus:ring-settings-cyan-700 disabled:cursor-not-allowed disabled:opacity-50";
export const inputCls =
  "min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm disabled:bg-slate-100 disabled:text-slate-500";

export function Skeleton({ label }: { label: string }) {
  return <div role="status" aria-label={label} className="h-32 animate-pulse rounded-xl bg-settings-cyan-50" />;
}

/** Shown to members: they can read but not change. */
export function ReadOnlyNotice() {
  return (
    <p role="note" className="rounded-lg border border-settings-cyan-200 bg-settings-cyan-50 p-3 text-sm text-settings-cyan-900">
      You can view these settings. Only an owner of the organisation can change them.
    </p>
  );
}
